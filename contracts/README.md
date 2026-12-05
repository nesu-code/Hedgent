# HedgentMarket contracts

Single-series, fully collateralized LONG/SHORT claims market on a cost benchmark index, for Hedera testnet proof-of-concept only. Not a production system: no upgrade path, no arbitrary withdrawal, no silent fallback. If no qualifying publisher observation arrives before the settlement deadline, collateral stays locked in the vault — there is deliberately no escape hatch.

## HTS interface source

`src/IHederaTokenService.sol` is a narrow subset of the official Hedera Token Service precompile interface, copied from:
<https://github.com/hiero-ledger/hiero-contracts/blob/main/contracts/token-service/IHederaTokenService.sol>

The vault uses `createFungibleToken`, `mintToken`, `burnToken`, `transferToken`, and `associateToken`. Response code `22` is `SUCCESS`; `194` (`TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT`) is accepted when associating USDC.

## Setup flow

1. Deploy `HedgentMarket(collateral, maker, publisher, expiry, settlementDeadline, lowerE6, upperE6)`. Collateral must be a 6-decimals token (test USDC); `lowerE6 < upperE6`; `now < expiry < settlementDeadline`. The deployer becomes the one-shot `provisioner`.
2. Externally provision two zero-decimal native HTS tokens (LONG and SHORT): this vault as treasury, the vault contract as sole supply key, no admin key, no other keys, no custom fees. Key structure and treasury are operational trust requirements — the contract verifies only what is checkable on chain.
3. Before any funding, verify on testnet (Mirror Node / HashScan): treasury account is the vault, supply key is the contract, zero decimals, zero supply, no custom fees.
4. `provisioner` calls `initializeClaims(long, short)` once, before expiry. It reverts on nonzero supply, nonzero decimals, or tokens colliding with each other or the collateral. Initialization also performs the vault's USDC association (`associateToken`), because HTS requires association before the first collateral deposit; the external HTS claim tokens are already associated with their treasury (the vault) at creation time.
5. Maker and taker accounts must be pre-associated with the claim tokens (and hold/approve collateral) before any mint, fill or redemption transfer can succeed.

## Prices, nonces, settlement

- All collateral amounts are micro-units (6 decimals). One matched pair (1 LONG + 1 SHORT) costs exactly `1_000_000` micros = 1 USDC.
- `mintPair(units)` collects `units * 1e6` collateral and requires the vault balance delta to match exactly (fee-on-transfer collateral breaks minting by design).
- Maker quotes are EIP-712 typed data (`Quote(uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker)`, domain name `HedgentMarket` version `1` — chain ID and verifying contract are bound by the domain separator). Each quote additionally binds the authorized taker.
- A quote nonce is global to the maker and consumed exactly once, before transfers; a fill either completes atomically or reverts everything including the nonce consumption. `cancelQuote(nonce)` burns a nonce without filling. Any partial size `units <= maxUnits` fills once — after that the nonce is spent and no further partial fill is possible.
- `unitPriceMicros` is the per-claim price in collateral micros, bounded to `1..1_000_000`.
- Settlement happens once: publisher calls `settle(indexE6, observedAt, evidenceHash)` with `expiry <= observedAt <= block.timestamp <= settlementDeadline`. LONG payout per claim is 0 at or below the lower bound, `1e6` at or above the upper bound, linear in between; SHORT pays exactly the remainder — the two always sum to the collateral.
- `redeem(side, units)` pulls claims back to the treasury via allowance, burns them through HTS, and pays `units * sideMicros`. A zero payout still burns the claims; only the collateral transfer is skipped.

## Test limitations — read before trusting

Tests run against a **mock HTS etched at `0x167`** plus a plain OpenZeppelin ERC20 standing in for test USDC. This proves how the market logic handles response codes, allowances and atomicity — it does **not** prove native HTS behavior on network: key enforcement, real precompile semantics, token association requirements, and mirror indexing are all absent.

### Funded spike checklist before any real demo

- [ ] Provision real HTS tokens on testnet; verify treasury/supply key/decimals/fees on HashScan and Mirror Node before funding.
- [ ] Confirm the vault contract can actually sign HTS precompile calls as supply key on network (contract-key delegation).
- [ ] Exercise one full real mint → fill → settle → redeem round trip with small amounts and inspect real response codes.
- [ ] Confirm claim token association requirements for maker/taker accounts (HTS receivers may need prior association).
- [ ] Rehearse expiry and deadline timing against real block times; confirm locked-collateral behavior is understood by operators.

## Test

```bash
pnpm install   # once, from repo root — installs @openzeppelin/contracts
forge test --root contracts
forge fmt --check --root contracts
```

## Native provisioning (preferred demo path)

`provisionClaims()` creates both claim tokens through HTS itself — this vault
as treasury, the contract as sole supply key, zero decimals/supply, no other
keys or custom fees, auto-renew 90 days. It is payable: HTS creation is priced
in HBAR, and exactly half of the nonzero even value funds each creation. The
legacy `initializeClaims` path remains for externally created tokens whose
attributes must be verified on the mirror before funding; treat it as trusted
legacy, not the demo default.

## Operator runbook (testnet, chain 296)

Run from `contracts/`. Use the same account to deploy and provision; only the
deployer can initialize the claims.

```sh
# 1. inspect/compile locally
forge build

# 2. deploy (constructor: collateral maker publisher expiry settlementDeadline lowerE6 upperE6)
#    collateral is testnet USDC at EVM 0x0000000000000000000000000000000000068cda
forge create --broadcast --rpc-url https://testnet.hashio.io/api --chain 296 \
  --private-key $DEPLOYER_KEY \
  src/HedgentMarket.sol:HedgentMarket \
  --constructor-args 0x0000000000000000000000000000000000068cda $MAKER $PUBLISHER $EXPIRY $DEADLINE $LOWER_E6 $UPPER_E6

# 3. provision claims natively (check current HTS creation pricing; budget two
#    fees and do not assume excess HBAR can be recovered)
cast send $MARKET 'provisionClaims()' --value $HTS_CREATE_VALUE \
  --rpc-url https://testnet.hashio.io/api --private-key $PROVISIONER_KEY

# 4. BEFORE ANY FUNDING verify on the mirror/HashScan:
#    - both tokens: treasury = vault, supply key = contract, zero decimals,
#      zero custom fees, no admin/freeze/wipe/kyc keys
#    - immutable config: collateral, maker, publisher, expiry, deadline, band
curl -s "https://testnet.mirrornode.hedera.com/api/v1/tokens/$LONG_TOKEN" | jq '.treasury_account_id,.supply_key'
```

## Manual token preparation (no CLI ever does this)

- **USDC association**: the vault self-associates at initialization. Maker and
  taker must associate testnet USDC `0.0.429274` themselves (SDK
  `TokenAssociateTransaction` or HIP-719 `associate()` on the token facade).
- **Claim association**: maker and taker must associate LONG and SHORT before
  receiving them. Fund each account with only the planned test USDC and HBAR.
- **Maker inventory**: as maker, approve the vault on the USDC token for
  `PAIRS * 1_000_000` micros, then call `mintPair(uint256)` with `PAIRS`.
  Approve the vault on the quoted claim token for the maximum offered units:
  `cast send "$CLAIM" 'approve(address,uint256)' "$MARKET" "$UNITS" --rpc-url https://testnet.hashio.io/api --private-key "$MAKER_KEY"`.
- **Hedger USDC**: approve the vault for at least the planned fill total:
  `cast send "$USDC" 'approve(address,uint256)' "$MARKET" "$TOTAL_MICROS" --rpc-url https://testnet.hashio.io/api --private-key "$HEDGER_PRIVATE_KEY"`.
- **Hedger redemption**: after a fill, approve the vault for the held claim
  units on the claim token before `redeem`, using the hedger key.

Mock completion is never assumed to prove native behavior — the funded spike
checklist above remains the gate before any demo.
