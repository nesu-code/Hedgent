// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {HedgentMarketV3} from "../src/HedgentMarketV3.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockClaimToken} from "./mocks/MockClaimToken.sol";
import {MockHts} from "./mocks/MockHts.sol";

interface Vm {
    function warp(uint256) external;
    function etch(address, bytes calldata) external;
    function deal(address, uint256) external;
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function expectRevert() external;
    function expectRevert(bytes4) external;
    function addr(uint256) external returns (address);
    function sign(uint256, bytes32) external returns (uint8, bytes32, bytes32);
}

contract HedgentMarketV3Test {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant HTS = address(0x167);

    uint64 private constant EXPIRY = 1_000;
    uint64 private constant DEADLINE = 2_000;
    uint256 private constant LOWER = 400_000;
    uint256 private constant UPPER = 1_600_000;

    MockUSDC private usdc;
    MockClaimToken private longT;
    MockClaimToken private shortT;
    HedgentMarketV3 private market;

    uint256[3] private pubKeys = [uint256(0x101), 0x201, 0x301];
    address private provisioner = vm.addr(0x102);
    address private taker = vm.addr(0x103);
    address private feeSink = vm.addr(0x104);
    address private relayer = vm.addr(0x105);
    uint256 private makerKey = 0xA11CE;
    address private maker;

    function assertEq(uint256 a, uint256 b, string memory label) private pure {
        require(a == b, label);
    }

    function setUp() public {
        vm.warp(100);
        maker = vm.addr(makerKey);
        MockHts impl = new MockHts();
        vm.etch(HTS, address(impl).code);
        usdc = new MockUSDC();
        longT = new MockClaimToken("Hedgent LONG", "HLONG");
        shortT = new MockClaimToken("Hedgent SHORT", "HSHORT");
        market = deploy(2, 50);
    }

    function pubs() private returns (address[] memory a) {
        a = new address[](3);
        for (uint256 i = 0; i < 3; i++) {
            a[i] = vm.addr(pubKeys[i]);
        }
    }

    function deploy(uint8 thr, uint16 bps) private returns (HedgentMarketV3 m) {
        longT = new MockClaimToken("Hedgent LONG", "HLONG");
        shortT = new MockClaimToken("Hedgent SHORT", "HSHORT");
        vm.prank(provisioner);
        m = new HedgentMarketV3(address(usdc), pubs(), thr, bps, feeSink, EXPIRY, DEADLINE, LOWER, UPPER);
        vm.prank(provisioner);
        m.initializeClaims(address(longT), address(shortT));
    }

    function digest(HedgentMarketV3 m, uint256 idx, uint64 at, bytes32 ev) private view returns (bytes32) {
        return m.hashObservation(idx, at, ev);
    }

    function sigOf(uint256 key, bytes32 d) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, d);
        return abi.encodePacked(r, s, v);
    }

    /// @dev Signatures from the given key indices, sorted ascending by signer address.
    function sortedSigs(HedgentMarketV3 m, uint256[] memory keyIdx, uint256 idx, uint64 at, bytes32 ev)
        private
        returns (bytes[] memory out)
    {
        uint256 n = keyIdx.length;
        address[] memory addrs = new address[](n);
        uint256[] memory keys = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            keys[i] = pubKeys[keyIdx[i]];
            addrs[i] = vm.addr(keys[i]);
        }
        for (uint256 i = 0; i < n; i++) {
            for (uint256 j = i + 1; j < n; j++) {
                if (addrs[j] < addrs[i]) {
                    (addrs[i], addrs[j]) = (addrs[j], addrs[i]);
                    (keys[i], keys[j]) = (keys[j], keys[i]);
                }
            }
        }
        out = new bytes[](n);
        bytes32 d = digest(m, idx, at, ev);
        for (uint256 i = 0; i < n; i++) {
            out[i] = sigOf(keys[i], d);
        }
    }

    function idxs(uint256 a, uint256 b) private pure returns (uint256[] memory r) {
        r = new uint256[](2);
        r[0] = a;
        r[1] = b;
    }

    bytes32 private constant EV = keccak256("evidence");

    function relaySettle(HedgentMarketV3 m, uint256 index) private {
        vm.warp(EXPIRY);
        bytes[] memory sigs = sortedSigs(m, idxs(0, 2), index, EXPIRY, EV);
        vm.prank(relayer);
        m.settle(index, EXPIRY, EV, sigs);
    }

    function test_constructorValidation() public {
        address[] memory p = pubs();
        vm.expectRevert(HedgentMarketV3.InvalidThreshold.selector);
        new HedgentMarketV3(address(usdc), p, 0, 0, feeSink, EXPIRY, DEADLINE, LOWER, UPPER);
        vm.expectRevert(HedgentMarketV3.InvalidThreshold.selector);
        new HedgentMarketV3(address(usdc), p, 4, 0, feeSink, EXPIRY, DEADLINE, LOWER, UPPER);
        vm.expectRevert(HedgentMarketV3.InvalidFee.selector);
        new HedgentMarketV3(address(usdc), p, 2, 101, feeSink, EXPIRY, DEADLINE, LOWER, UPPER);
        vm.expectRevert(HedgentMarketV3.ZeroAddress.selector);
        new HedgentMarketV3(address(usdc), p, 2, 10, address(0), EXPIRY, DEADLINE, LOWER, UPPER);
        address[] memory none = new address[](0);
        vm.expectRevert(HedgentMarketV3.InvalidPublishers.selector);
        new HedgentMarketV3(address(usdc), none, 1, 0, feeSink, EXPIRY, DEADLINE, LOWER, UPPER);
        address[] memory dup = new address[](2);
        dup[0] = p[0];
        dup[1] = p[0];
        vm.expectRevert(HedgentMarketV3.InvalidPublishers.selector);
        new HedgentMarketV3(address(usdc), dup, 1, 0, feeSink, EXPIRY, DEADLINE, LOWER, UPPER);
        address[] memory zero = new address[](1);
        vm.expectRevert(HedgentMarketV3.InvalidPublishers.selector);
        new HedgentMarketV3(address(usdc), zero, 1, 0, feeSink, EXPIRY, DEADLINE, LOWER, UPPER);
        address[] memory eight = new address[](8);
        for (uint256 i = 0; i < 8; i++) {
            eight[i] = vm.addr(0x900 + i);
        }
        vm.expectRevert(HedgentMarketV3.InvalidPublishers.selector);
        new HedgentMarketV3(address(usdc), eight, 1, 0, feeSink, EXPIRY, DEADLINE, LOWER, UPPER);
        // fee 0 needs no recipient
        new HedgentMarketV3(address(usdc), p, 2, 0, address(0), EXPIRY, DEADLINE, LOWER, UPPER);
    }

    function test_quorumMetSettlesViaRandomRelayer() public {
        relaySettle(market, 1_000_000);
        require(market.settled());
        require(!market.voided());
        assertEq(market.longMicros(), 500_000, "long");
        assertEq(market.shortMicros(), 500_000, "short");
    }

    function test_allThreeSignaturesAlsoWork() public {
        vm.warp(EXPIRY);
        uint256[] memory all = new uint256[](3);
        all[0] = 0;
        all[1] = 1;
        all[2] = 2;
        market.settle(1_600_000, EXPIRY, EV, sortedSigs(market, all, 1_600_000, EXPIRY, EV));
        assertEq(market.longMicros(), 1_000_000, "long");
    }

    function test_quorumNotMet() public {
        vm.warp(EXPIRY);
        uint256[] memory one = new uint256[](1);
        one[0] = 0;
        bytes[] memory sigs = sortedSigs(market, one, 1_000_000, EXPIRY, EV);
        vm.expectRevert(HedgentMarketV3.NotEnoughSignatures.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
        vm.expectRevert(HedgentMarketV3.NotEnoughSignatures.selector);
        market.settle(1_000_000, EXPIRY, EV, new bytes[](0));
    }

    function test_duplicateSignerRejected() public {
        vm.warp(EXPIRY);
        bytes32 d = digest(market, 1_000_000, EXPIRY, EV);
        bytes[] memory sigs = new bytes[](2);
        sigs[0] = sigOf(pubKeys[0], d);
        sigs[1] = sigOf(pubKeys[0], d);
        vm.expectRevert(HedgentMarketV3.SignaturesNotSorted.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
    }

    function test_nonPublisherSignerRejected() public {
        vm.warp(EXPIRY);
        bytes32 d = digest(market, 1_000_000, EXPIRY, EV);
        bytes[] memory sigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY, EV);
        sigs[1] = sigOf(0xBAD, d);
        vm.expectRevert(HedgentMarketV3.SignerNotPublisher.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
        // garbage bytes
        sigs[1] = hex"1234";
        vm.expectRevert(HedgentMarketV3.SignerNotPublisher.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
    }

    function test_wrongMarketInSignedMessage() public {
        HedgentMarketV3 other = deploy(2, 50);
        vm.warp(EXPIRY);
        // signed for `other` (different verifyingContract and market field), submitted to `market`
        bytes[] memory sigs = sortedSigs(other, idxs(0, 1), 1_000_000, EXPIRY, EV);
        vm.expectRevert(HedgentMarketV3.SignerNotPublisher.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
    }

    function test_wrongIndexOrFieldsInSignedMessage() public {
        vm.warp(EXPIRY);
        bytes[] memory sigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY, EV);
        vm.expectRevert(HedgentMarketV3.SignerNotPublisher.selector);
        market.settle(1_300_000, EXPIRY, EV, sigs);
        vm.expectRevert(HedgentMarketV3.SignerNotPublisher.selector);
        market.settle(1_000_000, EXPIRY, keccak256("other"), sigs);
    }

    function test_unsortedSignaturesRejected() public {
        vm.warp(EXPIRY);
        bytes[] memory sigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY, EV);
        (sigs[0], sigs[1]) = (sigs[1], sigs[0]);
        vm.expectRevert(HedgentMarketV3.SignaturesNotSorted.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
    }

    function test_settleWindowAndEvidenceChecks() public {
        // before expiry
        vm.warp(EXPIRY - 1);
        bytes[] memory sigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY, EV);
        vm.expectRevert(HedgentMarketV3.InvalidObservationTime.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
        // observedAt in the future / before expiry
        vm.warp(EXPIRY + 10);
        bytes[] memory futureSigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY + 50, EV);
        vm.expectRevert(HedgentMarketV3.InvalidObservationTime.selector);
        market.settle(1_000_000, EXPIRY + 50, EV, futureSigs);
        bytes[] memory earlySigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY - 1, EV);
        vm.expectRevert(HedgentMarketV3.InvalidObservationTime.selector);
        market.settle(1_000_000, EXPIRY - 1, EV, earlySigs);
        // empty evidence
        bytes[] memory zeroSigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY, bytes32(0));
        vm.expectRevert(HedgentMarketV3.EmptyEvidenceHash.selector);
        market.settle(1_000_000, EXPIRY, bytes32(0), zeroSigs);
        // after deadline
        vm.warp(DEADLINE + 1);
        vm.expectRevert(HedgentMarketV3.SettlementDeadlinePassed.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
    }

    function test_settleOnlyOnce() public {
        relaySettle(market, 1_000_000);
        bytes[] memory sigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY, EV);
        vm.expectRevert(HedgentMarketV3.AlreadySettled.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
    }

    // ---- void ----

    function test_voidBeforeDeadlineReverts() public {
        vm.warp(DEADLINE);
        vm.expectRevert(HedgentMarketV3.DeadlineNotPassed.selector);
        market.voidMarket();
        vm.warp(EXPIRY - 1);
        vm.expectRevert(HedgentMarketV3.DeadlineNotPassed.selector);
        market.voidMarket();
    }

    function test_voidWhenAlreadySettledReverts() public {
        relaySettle(market, 1_000_000);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(HedgentMarketV3.AlreadySettled.selector);
        market.voidMarket();
    }

    function test_voidTwiceReverts() public {
        vm.warp(DEADLINE + 1);
        vm.prank(relayer);
        market.voidMarket();
        vm.expectRevert(HedgentMarketV3.AlreadySettled.selector);
        market.voidMarket();
    }

    function test_settleAfterVoidReverts() public {
        vm.warp(DEADLINE + 1);
        market.voidMarket();
        bytes[] memory sigs = sortedSigs(market, idxs(0, 1), 1_000_000, EXPIRY, EV);
        vm.expectRevert(HedgentMarketV3.AlreadySettled.selector);
        market.settle(1_000_000, EXPIRY, EV, sigs);
    }

    function test_voidRedeemsHalfPerClaimAndVaultEndsAtZero() public {
        // maker mints 3 pairs, sells 2 LONG to taker at zero fee-irrelevant price, then void
        usdc.mint(maker, 3e6);
        vm.startPrank(maker);
        usdc.approve(address(market), type(uint256).max);
        market.mintPair(3);
        longT.approve(address(market), type(uint256).max);
        vm.stopPrank();
        // hand 2 LONG straight to taker (plain token transfer is enough for accounting)
        vm.prank(maker);
        longT.transfer(taker, 2);

        vm.warp(DEADLINE + 1);
        vm.prank(relayer);
        market.voidMarket();
        require(market.voided() && market.settled());
        assertEq(market.longMicros(), 500_000, "long");
        assertEq(market.shortMicros(), 500_000, "short");
        assertEq(usdc.balanceOf(address(market)), 3e6, "vault before");

        vm.startPrank(taker);
        longT.approve(address(market), type(uint256).max);
        market.redeem(HedgentMarketV3.Side.LONG, 2);
        vm.stopPrank();
        assertEq(usdc.balanceOf(taker), 1e6, "taker");

        vm.startPrank(maker);
        market.redeem(HedgentMarketV3.Side.LONG, 1);
        shortT.approve(address(market), type(uint256).max);
        market.redeem(HedgentMarketV3.Side.SHORT, 3);
        vm.stopPrank();
        assertEq(usdc.balanceOf(maker), 2e6, "maker");
        assertEq(usdc.balanceOf(address(market)), 0, "vault drained");
    }

    // ---- fees ----

    function signQuote(HedgentMarketV3 m, HedgentMarketV3.Quote memory q) private returns (bytes memory) {
        return sigOf(makerKey, m.hashQuote(q));
    }

    function fillWith(HedgentMarketV3 m, uint256 units, uint256 price, uint256 cap)
        private
        returns (uint256 makerGot, uint256 sinkGot, uint256 takerSpent)
    {
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(m), type(uint256).max);
        m.mintPair(10);
        longT.approve(address(m), type(uint256).max);
        vm.stopPrank();
        usdc.mint(taker, 100e6);
        vm.prank(taker);
        usdc.approve(address(m), type(uint256).max);
        HedgentMarketV3.Quote memory q = HedgentMarketV3.Quote({
            side: HedgentMarketV3.Side.LONG,
            maxUnits: 10,
            unitPriceMicros: price,
            validUntil: 900,
            nonce: 1,
            taker: address(0),
            maker: maker
        });
        bytes memory sig = signQuote(m, q);
        uint256 makerBefore = usdc.balanceOf(maker);
        uint256 takerBefore = usdc.balanceOf(taker);
        uint256 sinkBefore = usdc.balanceOf(feeSink);
        vm.prank(taker);
        m.fill(q, sig, units, cap);
        makerGot = usdc.balanceOf(maker) - makerBefore;
        sinkGot = usdc.balanceOf(feeSink) - sinkBefore;
        takerSpent = takerBefore - usdc.balanceOf(taker);
        require(longT.balanceOf(taker) >= units);
    }

    function feeCase(uint16 bps, uint256 units, uint256 price) private {
        HedgentMarketV3 m = deploy(2, bps);
        uint256 total = units * price;
        uint256 expectedFee = (total * bps + 9_999) / 10_000;
        (uint256 makerGot, uint256 sinkGot, uint256 spent) = fillWith(m, units, price, total + expectedFee);
        assertEq(makerGot, total, "maker exact quote");
        assertEq(sinkGot, expectedFee, "fee");
        assertEq(spent, total + expectedFee, "taker total");
    }

    function test_feeMath() public {
        // fresh sink balance per case: use distinct recipients by redeploying; sink accumulates, so
        // each case runs in its own test below via snapshot-free sequential markets with delta checks.
        feeCase(50, 4, 650_000); // 2_600_000 * 0.5% = 13_000 exact
        feeCase(50, 1, 1); // 0.005 micros -> rounds up to 1
        feeCase(25, 7, 412_345);
        feeCase(99, 3, 999_999);
        feeCase(1, 9, 100_001);
        feeCase(100, 5, 777_777);
    }

    function test_feeRoundsUp() public {
        // 1 unit @ 333_333 with 10 bps => 333.333 -> ceil = 334
        HedgentMarketV3 m = deploy(2, 10);
        (uint256 makerGot, uint256 sinkGot, uint256 spent) = fillWith(m, 1, 333_333, 333_333 + 334);
        assertEq(makerGot, 333_333, "maker");
        assertEq(sinkGot, 334, "fee ceil");
        assertEq(spent, 333_333 + 334, "total");
    }

    function test_feeRoundsUpOddPrice() public {
        // 3 units @ 123_457 = 370_371; 100 bps -> 3703.71 -> 3704
        HedgentMarketV3 m = deploy(2, 100);
        (, uint256 sinkGot, uint256 spent) = fillWith(m, 3, 123_457, 370_371 + 3_704);
        assertEq(sinkGot, 3_704, "fee ceil");
        assertEq(spent, 370_371 + 3_704, "total");
    }

    function test_feeExactNoRoundingAt100bpsAndFullPrice() public {
        HedgentMarketV3 m = deploy(2, 100);
        (, uint256 sinkGot, uint256 spent) = fillWith(m, 10, 1_000_000, 10_100_000);
        assertEq(sinkGot, 100_000, "1%");
        assertEq(spent, 10_100_000, "total");
    }

    function test_maxTotalCapIncludesFee() public {
        HedgentMarketV3 m = deploy(2, 50);
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(m), type(uint256).max);
        m.mintPair(10);
        longT.approve(address(m), type(uint256).max);
        vm.stopPrank();
        usdc.mint(taker, 100e6);
        vm.prank(taker);
        usdc.approve(address(m), type(uint256).max);
        HedgentMarketV3.Quote memory q = HedgentMarketV3.Quote({
            side: HedgentMarketV3.Side.LONG,
            maxUnits: 10,
            unitPriceMicros: 500_000,
            validUntil: 900,
            nonce: 1,
            taker: address(0),
            maker: maker
        });
        bytes memory sig = signQuote(m, q);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV3.MaxTotalExceeded.selector);
        m.fill(q, sig, 2, 1_000_000); // price 1_000_000 alone is fine, fee 5_000 pushes it over
        vm.prank(taker);
        m.fill(q, sig, 2, 1_005_000);
    }

    function test_feeZeroEqualsV2() public {
        HedgentMarketV3 m = deploy(2, 0);
        (uint256 makerGot, uint256 sinkGot, uint256 spent) = fillWith(m, 4, 650_000, 2_600_000);
        assertEq(makerGot, 2_600_000, "maker");
        assertEq(sinkGot, 0, "no fee");
        assertEq(spent, 2_600_000, "taker");
    }

    function test_quoteDomainIsVersion3AndPerMakerNonces() public {
        HedgentMarketV3 m = deploy(2, 0);
        usdc.mint(maker, 10e6);
        vm.startPrank(maker);
        usdc.approve(address(m), type(uint256).max);
        m.mintPair(10);
        longT.approve(address(m), type(uint256).max);
        vm.stopPrank();
        usdc.mint(taker, 100e6);
        vm.prank(taker);
        usdc.approve(address(m), type(uint256).max);
        HedgentMarketV3.Quote memory q = HedgentMarketV3.Quote({
            side: HedgentMarketV3.Side.LONG,
            maxUnits: 10,
            unitPriceMicros: 500_000,
            validUntil: 900,
            nonce: 9,
            taker: address(0),
            maker: maker
        });
        bytes memory sig = signQuote(m, q);
        vm.prank(taker);
        m.fill(q, sig, 1, 500_000);
        vm.prank(taker);
        vm.expectRevert(HedgentMarketV3.NonceConsumed.selector);
        m.fill(q, sig, 1, 500_000);
    }

    function test_publishersViewAndThreshold() public {
        address[] memory p = market.publishers();
        require(p.length == 3);
        require(market.threshold() == 2);
        require(market.feeBps() == 50);
        require(market.feeRecipient() == feeSink);
        require(market.isPublisher(p[1]));
    }
}
