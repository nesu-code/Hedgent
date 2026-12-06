// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IHederaTokenService} from "./IHederaTokenService.sol";

/// @notice V3 of HedgentMarket. Same permissionless order book as V2 (any account may sign a
/// quote, nonces are per maker) with three changes:
///  1. Settlement needs an M-of-N publisher quorum. Publishers only sign an EIP-712
///     `Observation` off-chain; ANYONE may relay the signatures to `settle`.
///  2. `voidMarket()` is callable by anyone after the settlement deadline when no
///     observation arrived. It settles at an even split, so every claim redeems at $0.50 and
///     collateral is never locked.
///  3. A protocol fee on fills: the taker pays `price + fee` where
///     `fee = ceil(price * feeBps / 10_000)` goes to `feeRecipient`. The fee is paid by the
///     taker on top of the quoted price; the maker always receives exactly the quoted price.
///     `feeBps == 0` behaves exactly like V2.
/// Claims are zero-decimal native HTS tokens whose treasury is this vault and whose sole
/// supply key is this contract. No upgrade path, no arbitrary withdrawal.
/// This is a testnet proof-of-concept, not a production system.
contract HedgentMarketV3 is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Side {
        LONG,
        SHORT
    }

    struct Quote {
        Side side;
        uint256 maxUnits;
        uint256 unitPriceMicros;
        uint64 validUntil;
        uint256 nonce;
        address taker;
        address maker;
    }

    bytes32 private constant OBSERVATION_TYPEHASH =
        keccak256("Observation(address market,uint256 indexE6,uint64 observedAt,bytes32 evidenceHash)");
    uint256 public constant MAX_PUBLISHERS = 7;
    uint16 public constant MAX_FEE_BPS = 100;
    uint256 private constant BPS = 10_000;
    uint256 private constant HALF_MICROS = 500_000;

    bytes32 private constant QUOTE_TYPEHASH = keccak256(
        "Quote(uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker,address maker)"
    );

    int64 private constant HTS_SUCCESS = 22;
    int64 private constant HTS_ALREADY_ASSOCIATED = 194;
    uint256 private constant HTS_KEY_SUPPLY = 0x10;
    int64 private constant AUTO_RENEW_PERIOD = 7_776_000;
    uint256 private constant MICROS_PER_UNIT = 1_000_000;

    IHederaTokenService private constant HTS = IHederaTokenService(address(0x167));

    IERC20 public immutable collateral;
    address public immutable feeRecipient;
    uint16 public immutable feeBps;
    uint8 public immutable threshold;
    address[] private _publishers;
    mapping(address => bool) public isPublisher;
    address public immutable provisioner;
    uint64 public immutable expiry;
    uint64 public immutable settlementDeadline;
    uint256 public immutable lowerE6;
    uint256 public immutable upperE6;

    address public longToken;
    address public shortToken;
    bool public claimsInitialized;

    mapping(address maker => mapping(uint256 nonce => bool consumed)) public makerNonces;

    bool public settled;
    bool public voided;
    uint256 public settledIndexE6;
    uint256 public longMicros;
    uint256 public shortMicros;

    event ClaimsInitialized(address indexed longToken, address indexed shortToken);
    event PairMinted(address indexed account, uint256 units);
    event TradeFilled(
        address indexed taker,
        address indexed maker,
        uint256 indexed nonce,
        Side side,
        uint256 units,
        uint256 totalMicros,
        uint256 feeMicros
    );
    event QuoteCancelled(address indexed maker, uint256 indexed nonce);
    event Settled(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash, uint256 longMicros, uint256 shortMicros);
    event Voided(uint256 longMicros, uint256 shortMicros);
    event Redeemed(address indexed account, Side side, uint256 units, uint256 payoutMicros);

    error HtsError(int64 code);
    error UnexpectedMintSerials();
    error ZeroAddress();
    error InvalidBounds();
    error InvalidSchedule();
    error InvalidCollateralDecimals();
    error ClaimsAlreadyInitialized();
    error ClaimsNotInitialized();
    error InvalidClaimToken();
    error MarketExpired();
    error QuoteExpired();
    error WrongTaker();
    error TakerIsMaker();
    error InvalidUnits();
    error InvalidPrice();
    error NonceConsumed();
    error InvalidMakerSignature();
    error MaxTotalExceeded();
    error CollateralDeltaMismatch();
    error InvalidPublishers();
    error InvalidThreshold();
    error InvalidFee();
    error NotEnoughSignatures();
    error SignerNotPublisher();
    error SignaturesNotSorted();
    error DeadlineNotPassed();
    error NotProvisioner();
    error InvalidMaker();
    error AlreadySettled();
    error NotSettled();
    error InvalidObservationTime();
    error SettlementDeadlinePassed();
    error EmptyEvidenceHash();
    error InvalidProvisionValue();
    error HbarRefundFailed();
    error UnexpectedHbar();

    constructor(
        address collateral_,
        address[] memory publishers_,
        uint8 threshold_,
        uint16 feeBps_,
        address feeRecipient_,
        uint64 expiry_,
        uint64 settlementDeadline_,
        uint256 lowerE6_,
        uint256 upperE6_
    ) EIP712("HedgentMarket", "3") {
        if (collateral_ == address(0)) revert ZeroAddress();
        uint256 n = publishers_.length;
        if (n == 0 || n > MAX_PUBLISHERS) revert InvalidPublishers();
        if (threshold_ == 0 || threshold_ > n) revert InvalidThreshold();
        if (feeBps_ > MAX_FEE_BPS) revert InvalidFee();
        if (feeBps_ > 0 && feeRecipient_ == address(0)) revert ZeroAddress();
        for (uint256 i = 0; i < n; i++) {
            address p = publishers_[i];
            if (p == address(0) || isPublisher[p]) revert InvalidPublishers();
            isPublisher[p] = true;
            _publishers.push(p);
        }
        threshold = threshold_;
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
        if (IERC20Metadata(collateral_).decimals() != 6) revert InvalidCollateralDecimals();
        if (lowerE6_ >= upperE6_) revert InvalidBounds();
        if (block.timestamp >= expiry_ || expiry_ >= settlementDeadline_) revert InvalidSchedule();

        collateral = IERC20(collateral_);
        provisioner = msg.sender;
        expiry = expiry_;
        settlementDeadline = settlementDeadline_;
        lowerE6 = lowerE6_;
        upperE6 = upperE6_;
    }

    /// @notice Legacy externally provisioned initialization. The tokens must be created
    /// externally with this vault as treasury, this contract as sole supply key, zero
    /// decimals/supply and no other keys or custom fees — verify all attributes on the
    /// mirror before funding. For the demo path prefer `provisionClaims`, which creates
    /// the tokens natively with exactly those attributes.
    function initializeClaims(address long_, address short_) external nonReentrant {
        if (msg.sender != provisioner) revert NotProvisioner();
        _initializeClaims(long_, short_);
    }

    /// @notice Native provisioning: creates both claim tokens through HTS with this vault
    /// as treasury, this contract as sole supply key, zero decimals and zero initial
    /// supply, no admin/transfer keys and no custom fees. Payable: HTS token creation is
    /// priced in HBAR; exactly half of a nonzero even value funds each creation. The
    /// network refunds unused HBAR to the vault, which returns it to the provisioner so
    /// no HBAR is stranded in a contract that has no withdrawal path.
    function provisionClaims() external payable nonReentrant {
        if (msg.sender != provisioner) revert NotProvisioner();
        if (claimsInitialized) revert ClaimsAlreadyInitialized();
        if (block.timestamp >= expiry) revert MarketExpired();
        if (msg.value == 0 || msg.value % 2 != 0) revert InvalidProvisionValue();

        uint256 balanceBefore = address(this).balance - msg.value;
        uint256 perTokenValue = msg.value / 2;
        address long_ = _createClaimToken("Hedgent LONG", "HGLONG", perTokenValue);
        address short_ = _createClaimToken("Hedgent SHORT", "HGSHORT", perTokenValue);
        _initializeClaims(long_, short_);

        uint256 unused = address(this).balance - balanceBefore;
        if (unused > 0) {
            (bool ok,) = payable(msg.sender).call{value: unused}("");
            if (!ok) revert HbarRefundFailed();
        }
    }

    /// @notice Accepts HBAR only as an HTS refund during provisioning; anything else
    /// would be locked forever, so it is rejected.
    receive() external payable {
        if (msg.sender != address(HTS)) revert UnexpectedHbar();
    }

    function _createClaimToken(string memory name, string memory symbol, uint256 value)
        private
        returns (address token)
    {
        IHederaTokenService.TokenKey[] memory keys = new IHederaTokenService.TokenKey[](1);
        keys[0] = IHederaTokenService.TokenKey({
            keyType: HTS_KEY_SUPPLY,
            key: IHederaTokenService.KeyValue({
                inheritAccountKey: false,
                contractId: address(this),
                ed25519: "",
                ECDSA_secp256k1: "",
                delegatableContractId: address(0)
            })
        });
        IHederaTokenService.HederaToken memory token_ = IHederaTokenService.HederaToken({
            name: name,
            symbol: symbol,
            treasury: address(this),
            memo: "",
            tokenSupplyType: false,
            maxSupply: 0,
            freezeDefault: false,
            tokenKeys: keys,
            expiry: IHederaTokenService.Expiry({
                second: 0, autoRenewAccount: address(this), autoRenewPeriod: AUTO_RENEW_PERIOD
            })
        });
        (int64 code, address tokenAddress) = HTS.createFungibleToken{value: value}(token_, 0, 0);
        if (code != HTS_SUCCESS) revert HtsError(code);
        return tokenAddress;
    }

    function _initializeClaims(address long_, address short_) private {
        if (claimsInitialized) revert ClaimsAlreadyInitialized();
        if (block.timestamp >= expiry) revert MarketExpired();
        if (
            long_ == address(0) || short_ == address(0) || long_ == short_ || long_ == address(collateral)
                || short_ == address(collateral)
        ) {
            revert InvalidClaimToken();
        }
        if (IERC20Metadata(long_).decimals() != 0 || IERC20Metadata(short_).decimals() != 0) {
            revert InvalidClaimToken();
        }
        if (IERC20(long_).totalSupply() != 0 || IERC20(short_).totalSupply() != 0) {
            revert InvalidClaimToken();
        }

        int64 code = HTS.associateToken(address(this), address(collateral));
        if (code != HTS_SUCCESS && code != HTS_ALREADY_ASSOCIATED) revert HtsError(code);

        longToken = long_;
        shortToken = short_;
        claimsInitialized = true;
        emit ClaimsInitialized(long_, short_);
    }

    /// @notice Mint a matched LONG+SHORT pair, fully backed by collateral.
    /// `units` whole zero-decimal claims of each side cost `units * 1e6` collateral micros.
    function mintPair(uint256 units) external nonReentrant {
        if (!claimsInitialized) revert ClaimsNotInitialized();
        if (block.timestamp >= expiry) revert MarketExpired();
        int64 amount = _toInt64(units);
        uint256 total = units * MICROS_PER_UNIT;

        uint256 before = collateral.balanceOf(address(this));
        collateral.safeTransferFrom(msg.sender, address(this), total);
        if (collateral.balanceOf(address(this)) != before + total) revert CollateralDeltaMismatch();

        _htsMint(longToken, amount);
        _htsMint(shortToken, amount);
        _htsTransfer(longToken, msg.sender, amount);
        _htsTransfer(shortToken, msg.sender, amount);

        emit PairMinted(msg.sender, units);
    }

    function hashQuote(Quote calldata q) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    QUOTE_TYPEHASH, q.side, q.maxUnits, q.unitPriceMicros, q.validUntil, q.nonce, q.taker, q.maker
                )
            )
        );
    }

    /// @notice Fill one signed quote from `q.maker` once, at any size up to `q.maxUnits`.
    /// The taker pays `units * price` to the maker plus `ceil(that * feeBps / 10_000)` to
    /// `feeRecipient`; `maxTotalMicros` caps price plus fee.
    /// `q.taker == address(0)` means anyone may fill; otherwise only that taker. The nonce is
    /// consumed (per maker) before transfers; any failure reverts the whole fill including it.
    function fill(Quote calldata q, bytes calldata makerSig, uint256 units, uint256 maxTotalMicros)
        external
        nonReentrant
    {
        if (!claimsInitialized) revert ClaimsNotInitialized();
        if (block.timestamp >= expiry) revert MarketExpired();
        if (block.timestamp >= q.validUntil) revert QuoteExpired();
        if (q.taker != address(0) && msg.sender != q.taker) revert WrongTaker();
        address maker = q.maker;
        if (maker == address(0) || maker == address(this)) revert InvalidMaker();
        if (msg.sender == maker) revert TakerIsMaker();
        if (units == 0 || units > q.maxUnits) revert InvalidUnits();
        if (q.unitPriceMicros == 0 || q.unitPriceMicros > MICROS_PER_UNIT) revert InvalidPrice();
        if (makerNonces[maker][q.nonce]) revert NonceConsumed();
        if (ECDSA.recover(hashQuote(q), makerSig) != maker) revert InvalidMakerSignature();

        uint256 totalMicros = units * q.unitPriceMicros;
        uint256 feeMicros = Math.mulDiv(totalMicros, feeBps, BPS, Math.Rounding.Ceil);
        if (totalMicros + feeMicros > maxTotalMicros) revert MaxTotalExceeded();

        makerNonces[maker][q.nonce] = true;

        collateral.safeTransferFrom(msg.sender, maker, totalMicros);
        if (feeMicros > 0) collateral.safeTransferFrom(msg.sender, feeRecipient, feeMicros);
        IERC20 claim = IERC20(q.side == Side.LONG ? longToken : shortToken);
        claim.safeTransferFrom(maker, msg.sender, units);

        emit TradeFilled(msg.sender, maker, q.nonce, q.side, units, totalMicros, feeMicros);
    }

    /// @notice Burn one of the caller's own quote nonces. Only the caller's nonce space is touched.
    function cancelQuote(uint256 nonce) external {
        makerNonces[msg.sender][nonce] = true;
        emit QuoteCancelled(msg.sender, nonce);
    }

    function hashObservation(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(OBSERVATION_TYPEHASH, address(this), indexE6, observedAt, evidenceHash))
        );
    }

    function publishers() external view returns (address[] memory) {
        return _publishers;
    }

    /// @notice One-shot settlement. Callable by ANYONE: authority comes from `threshold`
    /// distinct publisher signatures over the EIP-712 Observation. Signatures must be sorted
    /// by signer address strictly ascending (this makes duplicates impossible), and every
    /// supplied signature must be from a publisher.
    function settle(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash, bytes[] calldata signatures)
        external
        nonReentrant
    {
        if (settled) revert AlreadySettled();
        if (!claimsInitialized) revert ClaimsNotInitialized();
        if (block.timestamp < expiry) revert InvalidObservationTime();
        if (block.timestamp > settlementDeadline) revert SettlementDeadlinePassed();
        if (observedAt < expiry || observedAt > block.timestamp) revert InvalidObservationTime();
        if (evidenceHash == bytes32(0)) revert EmptyEvidenceHash();
        if (signatures.length < threshold) revert NotEnoughSignatures();

        bytes32 digest = hashObservation(indexE6, observedAt, evidenceHash);
        address last = address(0);
        for (uint256 i = 0; i < signatures.length; i++) {
            (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signatures[i]);
            if (err != ECDSA.RecoverError.NoError || !isPublisher[signer]) revert SignerNotPublisher();
            if (signer <= last) revert SignaturesNotSorted();
            last = signer;
        }

        settled = true;
        settledIndexE6 = indexE6;
        longMicros = indexE6 <= lowerE6
            ? 0
            : indexE6 >= upperE6 ? MICROS_PER_UNIT : Math.mulDiv(indexE6 - lowerE6, MICROS_PER_UNIT, upperE6 - lowerE6);
        shortMicros = MICROS_PER_UNIT - longMicros;

        emit Settled(indexE6, observedAt, evidenceHash, longMicros, shortMicros);
    }

    /// @notice Escape hatch: once the settlement deadline has passed with no settlement,
    /// anyone may void the market. Each claim then redeems at exactly $0.50, so one LONG plus
    /// one SHORT still redeems for exactly $1 and the vault drains to zero.
    function voidMarket() external nonReentrant {
        if (settled) revert AlreadySettled();
        if (!claimsInitialized) revert ClaimsNotInitialized();
        if (block.timestamp <= settlementDeadline) revert DeadlineNotPassed();

        settled = true;
        voided = true;
        longMicros = HALF_MICROS;
        shortMicros = HALF_MICROS;

        emit Voided(HALF_MICROS, HALF_MICROS);
    }

    /// @notice Burn settled claims back into the treasury and pay out exact collateral micros.
    /// A zero payout still burns the claims; only the collateral transfer is skipped.
    function redeem(Side side, uint256 units) external nonReentrant {
        if (!settled) revert NotSettled();
        int64 amount = _toInt64(units);

        IERC20 claim = IERC20(side == Side.LONG ? longToken : shortToken);
        uint256 sideMicros = side == Side.LONG ? longMicros : shortMicros;

        claim.safeTransferFrom(msg.sender, address(this), units);
        _htsBurn(address(claim), amount);

        uint256 payout = units * sideMicros;
        if (payout > 0) {
            collateral.safeTransfer(msg.sender, payout);
        }

        emit Redeemed(msg.sender, side, units, payout);
    }

    function payouts() external view returns (uint256 longPayoutMicros, uint256 shortPayoutMicros) {
        return (longMicros, shortMicros);
    }

    function _toInt64(uint256 units) internal pure returns (int64) {
        if (units == 0 || units > uint64(type(int64).max)) revert InvalidUnits();
        return int64(uint64(units));
    }

    function _htsMint(address token, int64 amount) internal {
        (int64 code,, int64[] memory serials) = HTS.mintToken(token, amount, new bytes[](0));
        if (code != HTS_SUCCESS) revert HtsError(code);
        if (serials.length != 0) revert UnexpectedMintSerials();
    }

    function _htsBurn(address token, int64 amount) internal {
        (int64 code,) = HTS.burnToken(token, amount, new int64[](0));
        if (code != HTS_SUCCESS) revert HtsError(code);
    }

    function _htsTransfer(address token, address recipient, int64 amount) internal {
        int64 code = HTS.transferToken(token, address(this), recipient, amount);
        if (code != HTS_SUCCESS) revert HtsError(code);
    }
}
