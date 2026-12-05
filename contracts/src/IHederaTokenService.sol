// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @notice Narrow subset of the official Hedera Token Service precompile interface.
/// Source: https://github.com/hiero-ledger/hiero-contracts/blob/main/contracts/token-service/IHederaTokenService.sol
/// Only the functions HedgentMarket uses are included; response codes are the raw
/// Hedera response codes (22 == SUCCESS).
interface IHederaTokenService {
    function mintToken(address token, int64 amount, bytes[] memory metadata)
        external
        returns (int64 responseCode, int64 newTotalSupply, int64[] memory serialNumbers);

    function burnToken(address token, int64 amount, int64[] memory serialNumbers)
        external
        returns (int64 responseCode, int64 newTotalSupply);

    function transferToken(address token, address sender, address recipient, int64 amount)
        external
        returns (int64 responseCode);

    function associateToken(address account, address token) external returns (int64 responseCode);
}
