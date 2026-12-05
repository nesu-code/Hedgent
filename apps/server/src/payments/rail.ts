/**
 * Trusted payment-rail seam. Production routes always use the default exact
 * functions below; injection exists only so local integration tests can drive
 * the state machine without network. There is no user-configurable override.
 */
import { readSignedPayment, verifySignedPayment, submitSignedPayment } from './x402.js';
import { confirmHederaPayment } from './hedera-settlement.js';

export type PaymentRail = {
  readSignedPayment: typeof readSignedPayment;
  verifySignedPayment: typeof verifySignedPayment;
  submitSignedPayment: typeof submitSignedPayment;
  confirmHederaPayment: typeof confirmHederaPayment;
};

export const defaultRail: PaymentRail = {
  readSignedPayment,
  verifySignedPayment,
  submitSignedPayment,
  confirmHederaPayment,
};
