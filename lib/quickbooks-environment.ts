/** Select the Intuit Accounting API origin for this deployment. */
export function quickBooksApiOrigin(environment = process.env.INTUIT_ENVIRONMENT): string {
  switch (environment) {
    case undefined:
    case 'sandbox':
      return 'https://sandbox-quickbooks.api.intuit.com';
    case 'production':
      return 'https://quickbooks.api.intuit.com';
    default:
      throw new Error('INTUIT_ENVIRONMENT must be sandbox or production');
  }
}
