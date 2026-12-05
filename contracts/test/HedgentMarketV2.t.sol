// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {HedgentMarketV2} from "../src/HedgentMarketV2.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockClaimToken} from "./mocks/MockClaimToken.sol";
import {MockHts} from "./mocks/MockHts.sol";

/// @dev Minimal subset of the canonical hevm cheatcode interface, only what this suite uses.
interface Vm {
    function warp(uint256) external;
    function etch(address, bytes calldata) external;
    function deal(address, uint256) external;
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function expectRevert() external;
    function expectRevert(bytes4) external;
    function expectRevert(bytes calldata) external;
    function addr(uint256) external returns (address);
    function sign(uint256, bytes32) external returns (uint8, bytes32, bytes32);
}

contract HedgentMarketV2Test {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address private constant HTS = address(0x167);

    uint64 private constant EXPIRY = 1_000;
    uint64 private constant DEADLINE = 2_000;
    uint256 private constant LOWER = 400_000; // 0.4 in e6 index terms
    uint256 private constant UPPER = 1_600_000;

    MockUSDC private usdc;
    MockClaimToken private longT;
    MockClaimToken private shortT;
    MockHts private hts;
    HedgentMarketV2 private market;

    address private publisher = vm.addr(0x101);
    address private provisioner = vm.addr(0x102);
    address private taker = vm.addr(0x103);
    uint256 private makerKey = 0xA11CE;
    address private maker;

    function assertEq(uint256 actual, uint256 expected, string memory label) private pure {
        require(actual == expected, label);
    }

    function assertEq(uint256 actual, uint256 expected) private pure {
        require(actual == expected);
    }

    function assertTrue(bool value) private pure {
        require(value);
    }

    function assertFalse(bool value) private pure {
        require(!value);
    }

    function assertEq(address actual, address expected) private pure {
        require(actual == expected);
    }

    function setUp() public {
        vm.warp(100);
        maker = vm.addr(makerKey);

        MockHts impl = new MockHts();
        vm.etch(HTS, address(impl).code);
        hts = MockHts(payable(HTS));

        usdc = new MockUSDC();
        longT = new MockClaimToken("Hedgent LONG", "HLONG");
        shortT = new MockClaimToken("Hedgent SHORT", "HSHORT");

        vm.prank(provisioner);
        market = new HedgentMarketV2(address(usdc), publisher, EXPIRY, DEADLINE, LOWER, UPPER);
        vm.prank(provisioner);
        market.initializeClaims(address(longT), address(shortT));
        vm.deal(provisioner, 2 ether);
        vm.deal(taker, 2 ether);
    }

    function quoteFor(address t, uint256 maxUnits, uint256 price, uint256 nonce)
        private
        view
        returns (HedgentMarketV2.Quote memory)
    {
        return HedgentMarketV2.Quote({
            side: HedgentMarketV2.Side.LONG,
            maxUnits: maxUnits,
            unitPriceMicros: price,
            validUntil: 900,
            nonce: nonce,
            taker: t,
            maker: maker
        });
    }

    function signQuote(HedgentMarketV2.Quote memory q) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(makerKey, market.hashQuote(q));
        return abi.encodePacked(r, s, v);
    }

    /// @dev Maker mints a pair, then taker fills part of one side.
    function setupFill(uint256 mintUnits, uint256 fillUnits, uint256 price) private returns (uint256 nonce) {
        nonce = 7;
        usdc.mint(maker, mintUnits * 1e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(mintUnits);
        longT.approve(address(market), type(uint256).max);
        shortT.approve(address(market), type(uint256).max);
        vm.stopPrank();

        usdc.mint(taker, fillUnits * price + 1e6);
        vm.prank(taker);
        usdc.approve(address(market), type(uint256).max);
        HedgentMarketV2.Quote memory q = quoteFor(taker, mintUnits, price, nonce);
        bytes memory sig = signQuote(q);
        vm.prank(taker);
        market.fill(q, sig, fillUnits, fillUnits * price);
    }

    function settleAt(uint256 index) private {
        vm.warp(EXPIRY);
        vm.prank(publisher);
        market.settle(index, EXPIRY, keccak256("evidence"));
    }

    function test_constructorRevertsOnBadConfig() public {
        vm.expectRevert(HedgentMarketV2.ZeroAddress.selector);
        new HedgentMarketV2(address(0), publisher, EXPIRY, DEADLINE, LOWER, UPPER);
        vm.expectRevert(HedgentMarketV2.InvalidBounds.selector);
        new HedgentMarketV2(address(usdc), publisher, EXPIRY, DEADLINE, UPPER, LOWER);
        vm.expectRevert(HedgentMarketV2.InvalidSchedule.selector);
        new HedgentMarketV2(address(usdc), publisher, 100, DEADLINE, LOWER, UPPER);
        vm.expectRevert(HedgentMarketV2.InvalidSchedule.selector);
        new HedgentMarketV2(address(usdc), publisher, DEADLINE, DEADLINE, LOWER, UPPER);
    }

    function test_initializeClaimsOneShotAndProvisionerOnly() public {
        vm.prank(provisioner);
        vm.expectRevert(HedgentMarketV2.ClaimsAlreadyInitialized.selector);
        market.initializeClaims(address(longT), address(shortT));

        HedgentMarketV2 fresh;
        vm.prank(provisioner);
        fresh = new HedgentMarketV2(address(usdc), publisher, EXPIRY, DEADLINE, LOWER, UPPER);
        vm.prank(taker);
        vm.expectRevert();
        fresh.initializeClaims(address(longT), address(shortT));
    }

    function test_initializeAssociatesCollateralToken() public {
        assertEq(uint256(uint160(hts.lastAssociatedAccount())), uint256(uint160(address(market))));
        assertEq(uint256(uint160(hts.lastAssociatedToken())), uint256(uint160(address(usdc))));
    }

    function test_initializeHtsAssociationFailureLeavesUninitialized() public {
        vm.prank(provisioner);
        HedgentMarketV2 fresh = new HedgentMarketV2(address(usdc), publisher, EXPIRY, DEADLINE, LOWER, UPPER);

        hts.setForcedCode(104); // arbitrary failure: not success, not already-associated
        vm.prank(provisioner);
        vm.expectRevert(abi.encodeWithSelector(HedgentMarketV2.HtsError.selector, int64(104)));
        fresh.initializeClaims(address(longT), address(shortT));
        assertFalse(fresh.claimsInitialized());
        assertEq(uint256(uint160(fresh.longToken())), 0);

        // already-associated is accepted and initialization completes
        hts.setForcedCode(194);
        vm.prank(provisioner);
        fresh.initializeClaims(address(longT), address(shortT));
        assertTrue(fresh.claimsInitialized());
        hts.setForcedCode(0);
    }

    function test_initializeRevertsOnBadTokens() public {
        vm.prank(provisioner);
        HedgentMarketV2 fresh = new HedgentMarketV2(address(usdc), publisher, EXPIRY, DEADLINE, LOWER, UPPER);
        vm.startPrank(provisioner);
        vm.expectRevert(HedgentMarketV2.InvalidClaimToken.selector);
        fresh.initializeClaims(address(0), address(shortT));
        vm.expectRevert(HedgentMarketV2.InvalidClaimToken.selector);
        fresh.initializeClaims(address(longT), address(longT));
        vm.expectRevert(HedgentMarketV2.InvalidClaimToken.selector);
        fresh.initializeClaims(address(usdc), address(shortT));
        vm.stopPrank();

        MockClaimToken nonzero = new MockClaimToken("X", "X");
        vm.prank(HTS);
        nonzero.htsMint(provisioner, 1);
        vm.prank(provisioner);
        vm.expectRevert(HedgentMarketV2.InvalidClaimToken.selector);
        fresh.initializeClaims(address(nonzero), address(shortT));

        vm.prank(provisioner);
        vm.expectRevert(HedgentMarketV2.InvalidClaimToken.selector);
        fresh.initializeClaims(address(usdc), address(usdc));
    }

    function test_mintPairCollectsExactCollateralAndDeliversBothClaims() public {
        usdc.mint(taker, 50e6);
        vm.startPrank(taker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(50);
        vm.stopPrank();

        assertEq(usdc.balanceOf(address(market)), 50e6);
        assertEq(longT.balanceOf(taker), 50);
        assertEq(shortT.balanceOf(taker), 50);
        assertEq(usdc.balanceOf(taker), 0);
    }

    function test_mintPairRevertsAfterExpiryAndWhenHtsFails() public {
        usdc.mint(taker, 10e6);
        vm.startPrank(taker);
        usdc.approve(address(market), type(uint256).max);

        hts.setForcedCode(104); // arbitrary non-success response code
        vm.expectRevert(abi.encodeWithSelector(HedgentMarketV2.HtsError.selector, int64(104)));
        market.mintPair(10);
        hts.setForcedCode(0);
        vm.stopPrank();

        // rollback was total: no collateral moved, no claims minted
        assertEq(usdc.balanceOf(taker), 10e6);
        assertEq(usdc.balanceOf(address(market)), 0);
        assertEq(longT.balanceOf(taker), 0);
        assertEq(longT.totalSupply(), 0);

        vm.warp(EXPIRY);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.MarketExpired.selector);
        market.mintPair(1);
    }

    function test_fillPartialSizeOnceTransfersExactly() public {
        setupFill(100, 30, 250_000);

        assertEq(longT.balanceOf(taker), 30, "taker bought 30 LONG at partial size");
        assertEq(longT.balanceOf(maker), 70);
        assertEq(shortT.balanceOf(maker), 100);
        assertEq(usdc.balanceOf(maker), 30 * 250_000, "fill proceeds only, mint collateral is locked in the vault");
        assertTrue(market.makerNonces(maker, 7));
    }

    function test_fillReplaySameNonceReverts() public {
        setupFill(10, 5, 250_000);
        HedgentMarketV2.Quote memory q = quoteFor(taker, 10, 250_000, 7);
        bytes memory sig = signQuote(q);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.NonceConsumed.selector);
        market.fill(q, sig, 1, 250_000);
    }

    function test_fillAfterCancelReverts() public {
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(10);
        vm.stopPrank();

        vm.prank(maker);
        market.cancelQuote(42);
        assertTrue(market.makerNonces(maker, 42));

        HedgentMarketV2.Quote memory q = quoteFor(taker, 10, 250_000, 42);
        bytes memory sig = signQuote(q);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.NonceConsumed.selector);
        market.fill(q, sig, 1, 250_000);
    }

    function test_cancelBurnsOnlyCallersNonceSpace() public {
        vm.prank(taker);
        market.cancelQuote(1);
        assertTrue(market.makerNonces(taker, 1));
        assertFalse(market.makerNonces(maker, 1));
    }

    function test_fillWrongTakerReverts() public {
        address other = vm.addr(0x104);
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(10);
        longT.approve(address(market), type(uint256).max);
        vm.stopPrank();

        HedgentMarketV2.Quote memory q = quoteFor(taker, 10, 250_000, 5);
        bytes memory sig = signQuote(q);
        usdc.mint(other, 1e6);
        vm.prank(other);
        vm.expectRevert(HedgentMarketV2.WrongTaker.selector);
        market.fill(q, sig, 1, 250_000);
    }

    function test_fillTamperedQuoteReverts() public {
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(10);
        longT.approve(address(market), type(uint256).max);
        vm.stopPrank();

        HedgentMarketV2.Quote memory signedQ = quoteFor(taker, 10, 250_000, 5);
        bytes memory sig = signQuote(signedQ);

        // same signature, tampered price — the recovered signer is no longer the maker
        HedgentMarketV2.Quote memory tampered = quoteFor(taker, 10, 100_000, 5);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.InvalidMakerSignature.selector);
        market.fill(tampered, sig, 1, 100_000);
        assertFalse(market.makerNonces(maker, 5));
    }

    function test_fillMaxTotalGuardReverts() public {
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(10);
        longT.approve(address(market), type(uint256).max);
        vm.stopPrank();

        HedgentMarketV2.Quote memory q = quoteFor(taker, 10, 250_000, 5);
        bytes memory sig = signQuote(q);
        usdc.mint(taker, 3e6);
        vm.startPrank(taker);
        usdc.approve(address(market), type(uint256).max);
        vm.expectRevert(HedgentMarketV2.MaxTotalExceeded.selector);
        market.fill(q, sig, 10, 10 * 250_000 - 1);
        vm.stopPrank();
        assertFalse(market.makerNonces(maker, 5));
    }

    function test_fillExpiredOrBadTermsRevert() public {
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(10);
        longT.approve(address(market), type(uint256).max);
        vm.stopPrank();
        usdc.mint(taker, 10e6);
        vm.prank(taker);
        usdc.approve(address(market), type(uint256).max);

        HedgentMarketV2.Quote memory q = quoteFor(taker, 10, 250_000, 5);
        bytes memory sig = signQuote(q);

        // at exactly validUntil, the quote is expired
        vm.warp(900);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.QuoteExpired.selector);
        market.fill(q, sig, 1, 250_000);
        vm.warp(100);

        HedgentMarketV2.Quote memory zeroPrice = quoteFor(taker, 10, 0, 6);
        bytes memory sigZero = signQuote(zeroPrice);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.InvalidPrice.selector);
        market.fill(zeroPrice, sigZero, 1, 0);

        HedgentMarketV2.Quote memory overPrice = quoteFor(taker, 10, 1_000_001, 7);
        bytes memory sigOver = signQuote(overPrice);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.InvalidPrice.selector);
        market.fill(overPrice, sigOver, 1, 1e6);

        bytes memory sigQ = signQuote(q);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.InvalidUnits.selector);
        market.fill(q, sigQ, 11, 11 * 250_000); // above maxUnits
    }

    function test_fillTakerLegFailureIsAtomic() public {
        // taker has no USDC allowance: whole fill reverts, nonce unconsumed
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(10);
        longT.approve(address(market), type(uint256).max);
        vm.stopPrank();

        HedgentMarketV2.Quote memory q = quoteFor(taker, 10, 250_000, 5);
        bytes memory sig = signQuote(q);
        usdc.mint(taker, 3e6);
        vm.prank(taker);
        vm.expectRevert();
        market.fill(q, sig, 10, 10 * 250_000);

        assertFalse(market.makerNonces(maker, 5));
        assertEq(usdc.balanceOf(maker), 0, "maker collateral stays locked in the vault");
        assertEq(usdc.balanceOf(taker), 3e6);
        assertEq(longT.balanceOf(taker), 0);
        assertEq(longT.balanceOf(maker), 10);
    }

    function test_fillMakerLegFailureIsAtomic() public {
        // maker never approved claims: fill reverts even though taker is fully funded
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(10);
        vm.stopPrank();

        HedgentMarketV2.Quote memory q = quoteFor(taker, 10, 250_000, 5);
        bytes memory sig = signQuote(q);
        usdc.mint(taker, 3e6);
        vm.startPrank(taker);
        usdc.approve(address(market), type(uint256).max);
        vm.expectRevert();
        market.fill(q, sig, 10, 10 * 250_000);
        vm.stopPrank();

        assertFalse(market.makerNonces(maker, 5));
        assertEq(usdc.balanceOf(taker), 3e6, "taker collateral untouched");
        assertEq(usdc.balanceOf(maker), 0, "maker collateral stays locked in the vault");
        assertEq(longT.balanceOf(taker), 0);
    }

    function test_settleGuards() public {
        vm.warp(500);
        vm.prank(publisher);
        vm.expectRevert(HedgentMarketV2.InvalidObservationTime.selector);
        market.settle(1e6, 500, keccak256("evidence")); // before expiry

        vm.warp(EXPIRY);
        vm.startPrank(publisher);
        vm.expectRevert(HedgentMarketV2.InvalidObservationTime.selector);
        market.settle(1e6, EXPIRY - 1, keccak256("evidence")); // stale observation
        vm.expectRevert(HedgentMarketV2.EmptyEvidenceHash.selector);
        market.settle(1e6, EXPIRY, bytes32(0));
        vm.stopPrank();

        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.NotPublisher.selector);
        market.settle(1e6, EXPIRY, keccak256("evidence"));

        vm.warp(DEADLINE + 1);
        vm.prank(publisher);
        vm.expectRevert(HedgentMarketV2.SettlementDeadlinePassed.selector);
        market.settle(1e6, EXPIRY, keccak256("evidence"));
    }

    function test_settleOnceOnly() public {
        settleAt(1e6);
        vm.prank(publisher);
        vm.expectRevert(HedgentMarketV2.AlreadySettled.selector);
        market.settle(1e6, EXPIRY, keccak256("evidence2"));
    }

    function test_fullLifecyclePayoutBalancesAndConservation() public {
        // maker mints 100 pairs, taker buys 30 LONG at 0.25
        setupFill(100, 30, 250_000);
        settleAt(1_000_000); // inside band: (1.0-0.4)/(1.6-0.4) = 0.5

        (uint256 longMicros, uint256 shortMicros) = market.payouts();
        assertEq(longMicros, 500_000);
        assertEq(shortMicros, 500_000);

        uint256 vaultBefore = usdc.balanceOf(address(market));

        vm.startPrank(taker);
        longT.approve(address(market), type(uint256).max);
        market.redeem(HedgentMarketV2.Side.LONG, 30);
        vm.stopPrank();
        assertEq(usdc.balanceOf(taker), 1e6 + 30 * 500_000, "taker leftover plus long payout");
        assertEq(longT.balanceOf(taker), 0);
        assertEq(longT.totalSupply(), 70, "taker longs burned");

        vm.startPrank(maker);
        longT.approve(address(market), type(uint256).max);
        shortT.approve(address(market), type(uint256).max);
        market.redeem(HedgentMarketV2.Side.LONG, 70);
        market.redeem(HedgentMarketV2.Side.SHORT, 100);
        vm.stopPrank();

        // pair conservation: every claim redeemed, vault pays out exactly the 100e6 backing
        assertEq(longT.totalSupply(), 0);
        assertEq(shortT.totalSupply(), 0);
        assertEq(usdc.balanceOf(address(market)), vaultBefore - 100e6);
    }

    function test_secondRedemptionOfBurnedUnitsCannotMoveBalances() public {
        setupFill(10, 10, 250_000);
        settleAt(1_000_000); // 0.5 / 0.5 inside the band

        vm.startPrank(taker);
        longT.approve(address(market), type(uint256).max);
        market.redeem(HedgentMarketV2.Side.LONG, 10);
        assertEq(longT.balanceOf(taker), 0);

        uint256 takerUsdc = usdc.balanceOf(taker);
        uint256 vaultUsdc = usdc.balanceOf(address(market));
        vm.expectRevert();
        market.redeem(HedgentMarketV2.Side.LONG, 10); // same units were burned
        vm.stopPrank();

        assertEq(usdc.balanceOf(taker), takerUsdc, "no second payout");
        assertEq(usdc.balanceOf(address(market)), vaultUsdc, "vault unchanged");
        assertEq(longT.totalSupply(), 0, "nothing reminted");
    }

    function test_zeroPayoutStillBurns() public {
        setupFill(10, 10, 250_000);
        settleAt(LOWER); // at lower bound: long pays zero

        (uint256 longMicros, uint256 shortMicros) = market.payouts();
        assertEq(longMicros, 0);
        assertEq(shortMicros, 1e6);

        uint256 takerUsdcBefore = usdc.balanceOf(taker);
        vm.startPrank(taker);
        longT.approve(address(market), type(uint256).max);
        market.redeem(HedgentMarketV2.Side.LONG, 10);
        vm.stopPrank();

        assertEq(usdc.balanceOf(taker), takerUsdcBefore, "zero payout moves no collateral");
        assertEq(longT.balanceOf(taker), 0, "claims still burned");
        assertEq(longT.totalSupply(), 0);
    }

    function test_redeemBeforeSettlementReverts() public {
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.NotSettled.selector);
        market.redeem(HedgentMarketV2.Side.LONG, 1);
    }

    function testFuzz_payoutConservationAcrossBand(uint64 seed) public {
        uint256 index = uint256(seed) % (UPPER + 1e6);

        vm.prank(provisioner);
        HedgentMarketV2 fresh = new HedgentMarketV2(address(usdc), publisher, EXPIRY, DEADLINE, LOWER, UPPER);
        MockClaimToken fl = new MockClaimToken("L", "L");
        MockClaimToken fs = new MockClaimToken("S", "S");
        vm.prank(provisioner);
        fresh.initializeClaims(address(fl), address(fs));

        vm.warp(EXPIRY);
        vm.prank(publisher);
        fresh.settle(index, EXPIRY, keccak256("evidence"));

        (uint256 lm, uint256 sm) = fresh.payouts();
        assertEq(lm + sm, 1e6, "payouts always complementary");
        if (index <= LOWER) assertEq(lm, 0);
        if (index >= UPPER) assertEq(lm, 1e6);
        if (index > LOWER && index < UPPER) {
            assertEq(lm, ((index - LOWER) * 1e6) / (UPPER - LOWER));
        }
    }

    function freshMarket() internal returns (HedgentMarketV2) {
        vm.prank(provisioner);
        return new HedgentMarketV2(address(usdc), publisher, EXPIRY, DEADLINE, LOWER, UPPER);
    }

    function test_provisionClaimsCreatesAndInitializes() public {
        HedgentMarketV2 fresh = freshMarket();
        vm.prank(provisioner);
        fresh.provisionClaims{value: 2 ether}();
        assertTrue(fresh.claimsInitialized());
        address longAddr = fresh.longToken();
        address shortAddr = fresh.shortToken();
        assertTrue(longAddr != address(0) && shortAddr != address(0));
        assertTrue(longAddr != shortAddr);
        assertTrue(longAddr != address(usdc) && shortAddr != address(usdc));
        assertEq(MockClaimToken(longAddr).decimals(), uint256(0), "zero decimals long");
        assertEq(MockClaimToken(shortAddr).totalSupply(), uint256(0), "zero supply short");
        assertEq(hts.creations(), uint256(2), "two creations");
        assertEq(hts.creationValue(), uint256(2 ether), "full value forwarded");
        assertEq(hts.lastAssociatedAccount(), address(fresh));
        assertEq(hts.lastAssociatedToken(), address(usdc));
    }

    function test_provisionClaimsReturnsUnusedHbarToProvisioner() public {
        HedgentMarketV2 fresh = freshMarket();
        hts.setFeePerCreation(0.3 ether);
        vm.deal(provisioner, 10 ether);
        vm.prank(provisioner);
        fresh.provisionClaims{value: 2 ether}();
        assertEq(address(fresh).balance, 0, "no HBAR stranded in the vault");
        assertEq(provisioner.balance, 10 ether - 0.6 ether, "only the two creation fees are spent");
    }

    function test_vaultRejectsDirectHbarTransfers() public {
        HedgentMarketV2 fresh = freshMarket();
        vm.deal(taker, 1 ether);
        vm.prank(taker);
        (bool ok,) = address(fresh).call{value: 1 ether}("");
        assertFalse(ok);
    }

    function test_provisionClaimsRejectsOddOrZeroValue() public {
        HedgentMarketV2 fresh = freshMarket();
        vm.prank(provisioner);
        vm.expectRevert(HedgentMarketV2.InvalidProvisionValue.selector);
        fresh.provisionClaims{value: 0}();
        vm.prank(provisioner);
        vm.expectRevert(HedgentMarketV2.InvalidProvisionValue.selector);
        fresh.provisionClaims{value: 3 wei}();
    }

    function test_provisionClaimsOnlyProvisioner() public {
        HedgentMarketV2 fresh = freshMarket();
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.NotProvisioner.selector);
        fresh.provisionClaims{value: 2 ether}();
    }

    function test_provisionClaimsAfterExpiryReverts() public {
        HedgentMarketV2 fresh = freshMarket();
        vm.warp(EXPIRY);
        vm.prank(provisioner);
        vm.expectRevert(HedgentMarketV2.MarketExpired.selector);
        fresh.provisionClaims{value: 2 ether}();
    }

    // ---- permissionless maker coverage ----

    uint256 private makerBKey = 0xB0B;

    function signAs(uint256 key, HedgentMarketV2.Quote memory q) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, market.hashQuote(q));
        return abi.encodePacked(r, s, v);
    }

    /// @dev Any account mints a pair and approves claims.
    function inventoryFor(address who, uint256 units) private {
        usdc.mint(who, units * 1e6);
        vm.startPrank(who);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(units);
        longT.approve(address(market), type(uint256).max);
        shortT.approve(address(market), type(uint256).max);
        vm.stopPrank();
    }

    function fundTaker(address who, uint256 micros) private {
        usdc.mint(who, micros);
        vm.prank(who);
        usdc.approve(address(market), type(uint256).max);
    }

    function quoteBy(address m, address t, HedgentMarketV2.Side side, uint256 units, uint256 price, uint256 nonce)
        private
        pure
        returns (HedgentMarketV2.Quote memory)
    {
        return HedgentMarketV2.Quote({
            side: side, maxUnits: units, unitPriceMicros: price, validUntil: 900, nonce: nonce, taker: t, maker: m
        });
    }

    function test_thirdPartyMakerFillsAndGetsPaid() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(makerB, 20);
        fundTaker(taker, 10e6);
        HedgentMarketV2.Quote memory q = quoteBy(makerB, taker, HedgentMarketV2.Side.SHORT, 20, 300_000, 1);
        bytes memory sig = signAs(makerBKey, q);
        vm.prank(taker);
        market.fill(q, sig, 8, 8 * 300_000);
        assertEq(shortT.balanceOf(taker), 8);
        assertEq(shortT.balanceOf(makerB), 12);
        assertEq(longT.balanceOf(makerB), 20, "other side stays as inventory");
        assertEq(usdc.balanceOf(makerB), 8 * 300_000);
        assertTrue(market.makerNonces(makerB, 1));
        assertFalse(market.makerNonces(maker, 1));
    }

    function test_wildcardTakerAnyoneMayFill() public {
        address makerB = vm.addr(makerBKey);
        address anyone = vm.addr(0x777);
        inventoryFor(makerB, 5);
        fundTaker(anyone, 2e6);
        fundTaker(taker, 2e6);
        HedgentMarketV2.Quote memory q = quoteBy(makerB, address(0), HedgentMarketV2.Side.LONG, 5, 500_000, 3);
        bytes memory sig = signAs(makerBKey, q);
        vm.prank(anyone);
        market.fill(q, sig, 2, 1e6);
        assertEq(longT.balanceOf(anyone), 2);
        // one-shot: a second taker cannot reuse the wildcard quote
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.NonceConsumed.selector);
        market.fill(q, sig, 1, 500_000);
    }

    function test_specificTakerStillBound() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(makerB, 5);
        address other = vm.addr(0x778);
        fundTaker(other, 1e6);
        HedgentMarketV2.Quote memory q = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 5, 500_000, 3);
        bytes memory sig = signAs(makerBKey, q);
        vm.prank(other);
        vm.expectRevert(HedgentMarketV2.WrongTaker.selector);
        market.fill(q, sig, 1, 500_000);
    }

    function test_makerEqualsTakerReverts() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(makerB, 5);
        usdc.mint(makerB, 1e6);
        HedgentMarketV2.Quote memory wild = quoteBy(makerB, address(0), HedgentMarketV2.Side.LONG, 5, 500_000, 3);
        bytes memory sigWild = signAs(makerBKey, wild);
        vm.prank(makerB);
        vm.expectRevert(HedgentMarketV2.TakerIsMaker.selector);
        market.fill(wild, sigWild, 1, 500_000);
        HedgentMarketV2.Quote memory bound = quoteBy(makerB, makerB, HedgentMarketV2.Side.LONG, 5, 500_000, 4);
        bytes memory sigBound = signAs(makerBKey, bound);
        vm.prank(makerB);
        vm.expectRevert(HedgentMarketV2.TakerIsMaker.selector);
        market.fill(bound, sigBound, 1, 500_000);
    }

    function test_wrongSignerReverts() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(makerB, 5);
        fundTaker(taker, 1e6);
        // quote names makerB but was signed by the other key
        HedgentMarketV2.Quote memory q = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 5, 500_000, 3);
        bytes memory sig = signAs(makerKey, q);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.InvalidMakerSignature.selector);
        market.fill(q, sig, 1, 500_000);
        assertFalse(market.makerNonces(makerB, 3));
        assertFalse(market.makerNonces(maker, 3));
    }

    function test_sigCannotBeRelabelledToAnotherMaker() public {
        // A signs a quote; an attacker swaps q.maker to B (who holds inventory and approvals).
        // The digest changes, recovery differs, the fill reverts.
        address makerB = vm.addr(makerBKey);
        inventoryFor(makerB, 5);
        fundTaker(taker, 1e6);
        HedgentMarketV2.Quote memory signedByA = quoteBy(maker, taker, HedgentMarketV2.Side.LONG, 5, 100_000, 3);
        bytes memory sig = signAs(makerKey, signedByA);
        HedgentMarketV2.Quote memory relabelled = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 5, 100_000, 3);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.InvalidMakerSignature.selector);
        market.fill(relabelled, sig, 1, 100_000);
    }

    function test_nonceReuseIsScopedPerMaker() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(maker, 5);
        inventoryFor(makerB, 5);
        fundTaker(taker, 5e6);
        HedgentMarketV2.Quote memory qa = quoteBy(maker, taker, HedgentMarketV2.Side.LONG, 5, 400_000, 9);
        HedgentMarketV2.Quote memory qb = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 5, 450_000, 9);
        bytes memory sigA = signAs(makerKey, qa);
        bytes memory sigB = signAs(makerBKey, qb);
        vm.startPrank(taker);
        market.fill(qa, sigA, 1, 400_000);
        // same numeric nonce from a different maker is independent
        market.fill(qb, sigB, 1, 450_000);
        vm.expectRevert(HedgentMarketV2.NonceConsumed.selector);
        market.fill(qa, sigA, 1, 400_000);
        vm.expectRevert(HedgentMarketV2.NonceConsumed.selector);
        market.fill(qb, sigB, 1, 450_000);
        vm.stopPrank();
    }

    function test_cancelByOneMakerDoesNotBlockAnother() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(makerB, 5);
        fundTaker(taker, 2e6);
        vm.prank(maker);
        market.cancelQuote(11);
        HedgentMarketV2.Quote memory qb = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 5, 400_000, 11);
        bytes memory sigB = signAs(makerBKey, qb);
        vm.prank(taker);
        market.fill(qb, sigB, 1, 400_000);
        // makerB can cancel their own, and then it can no longer fill
        vm.prank(makerB);
        market.cancelQuote(12);
        HedgentMarketV2.Quote memory qc = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 5, 400_000, 12);
        bytes memory sigC = signAs(makerBKey, qc);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.NonceConsumed.selector);
        market.fill(qc, sigC, 1, 400_000);
    }

    function test_inventoryShortfallRevertsAtomically() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(makerB, 3);
        fundTaker(taker, 5e6);
        // quote offers 10 but the maker holds only 3
        HedgentMarketV2.Quote memory q = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 10, 400_000, 2);
        bytes memory sig = signAs(makerBKey, q);
        vm.prank(taker);
        vm.expectRevert();
        market.fill(q, sig, 4, 4 * 400_000);
        assertFalse(market.makerNonces(makerB, 2));
        assertEq(usdc.balanceOf(taker), 5e6);
        assertEq(longT.balanceOf(makerB), 3);
        // a fill within inventory still works afterwards
        vm.prank(taker);
        market.fill(q, sig, 3, 3 * 400_000);
        assertEq(longT.balanceOf(taker), 3);
    }

    function test_makerWithoutApprovalCannotFill() public {
        address makerB = vm.addr(makerBKey);
        usdc.mint(makerB, 5e6);
        vm.startPrank(makerB);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(5); // no claim approval
        vm.stopPrank();
        fundTaker(taker, 5e6);
        HedgentMarketV2.Quote memory q = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 5, 400_000, 2);
        bytes memory sig = signAs(makerBKey, q);
        vm.prank(taker);
        vm.expectRevert();
        market.fill(q, sig, 1, 400_000);
    }

    function test_expiryChecksApplyToThirdPartyQuotes() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(makerB, 5);
        fundTaker(taker, 5e6);
        HedgentMarketV2.Quote memory q = quoteBy(makerB, address(0), HedgentMarketV2.Side.LONG, 5, 400_000, 2);
        bytes memory sig = signAs(makerBKey, q);
        vm.warp(900);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.QuoteExpired.selector);
        market.fill(q, sig, 1, 400_000);
        // market expiry wins even when the quote claims a later validUntil
        HedgentMarketV2.Quote memory late = quoteBy(makerB, address(0), HedgentMarketV2.Side.LONG, 5, 400_000, 3);
        late.validUntil = 5_000;
        bytes memory sigLate = signAs(makerBKey, late);
        vm.warp(EXPIRY);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.MarketExpired.selector);
        market.fill(late, sigLate, 1, 400_000);
    }

    function test_zeroOrVaultMakerRejected() public {
        fundTaker(taker, 1e6);
        HedgentMarketV2.Quote memory q = quoteBy(address(0), address(0), HedgentMarketV2.Side.LONG, 5, 400_000, 2);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.InvalidMaker.selector);
        market.fill(q, hex"00", 1, 400_000);
        q.maker = address(market);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV2.InvalidMaker.selector);
        market.fill(q, hex"00", 1, 400_000);
    }

    function test_v2DigestDiffersFromV1Struct() public view {
        // v2 quotes carry the maker field and domain version "2": the digest is not
        // that of a v1 market, so no v1 signature can be replayed here.
        HedgentMarketV2.Quote memory q = quoteBy(maker, taker, HedgentMarketV2.Side.LONG, 5, 400_000, 2);
        bytes32 v1Struct = keccak256(
            abi.encode(
                keccak256(
                    "Quote(uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker)"
                ),
                q.side,
                q.maxUnits,
                q.unitPriceMicros,
                q.validUntil,
                q.nonce,
                q.taker
            )
        );
        require(market.hashQuote(q) != v1Struct);
    }

    function test_twoMakersLifecycleConservation() public {
        address makerB = vm.addr(makerBKey);
        inventoryFor(maker, 10);
        inventoryFor(makerB, 10);
        fundTaker(taker, 10e6);
        HedgentMarketV2.Quote memory qa = quoteBy(maker, taker, HedgentMarketV2.Side.LONG, 10, 400_000, 1);
        HedgentMarketV2.Quote memory qb = quoteBy(makerB, taker, HedgentMarketV2.Side.LONG, 10, 350_000, 1);
        bytes memory sigA = signAs(makerKey, qa);
        bytes memory sigB = signAs(makerBKey, qb);
        vm.startPrank(taker);
        market.fill(qa, sigA, 4, 4 * 400_000);
        market.fill(qb, sigB, 6, 6 * 350_000);
        longT.approve(address(market), type(uint256).max);
        vm.stopPrank();
        settleAt(1_000_000);
        uint256 before = usdc.balanceOf(taker);
        vm.prank(taker);
        market.redeem(HedgentMarketV2.Side.LONG, 10);
        assertEq(usdc.balanceOf(taker) - before, 10 * market.longMicros());
        vm.startPrank(maker);
        market.redeem(HedgentMarketV2.Side.LONG, 6);
        market.redeem(HedgentMarketV2.Side.SHORT, 10);
        vm.stopPrank();
        vm.startPrank(makerB);
        market.redeem(HedgentMarketV2.Side.LONG, 4);
        market.redeem(HedgentMarketV2.Side.SHORT, 10);
        vm.stopPrank();
        assertEq(usdc.balanceOf(address(market)), 0, "vault empty after all claims redeemed");
    }
}
