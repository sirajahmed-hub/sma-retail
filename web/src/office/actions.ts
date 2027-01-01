/** Plain names for the action codes kept in the audit log. The code itself is what is stored. */
const names: Record<string, string> = {
  '2fa.off': 'Two-step sign-in turned off', '2fa.on': 'Two-step sign-in turned on', 'account.added': 'Money account added', 'account.changed': 'Money account changed',
  'approval.given': 'Approval given', 'approval.used': 'Approval used', 'backup.made': 'Backup made', 'count.posted': 'Stock count posted', 'customer.added': 'Customer added',
  'customer.changed': 'Customer changed', 'customer.paid': 'Customer payment', demo: 'Demo shop created', 'drawer.cash': 'Cash in or out of drawer', 'drawer.cash.unapproved': 'Drawer cash, not approved',
  'expense.added': 'Expense added', 'expense.reversed': 'Expense reversed', 'offer.added': 'Offer added', 'offer.changed': 'Offer changed', 'order.added': 'Order made', 'order.cancel': 'Order cancelled',
  'order.order': 'Order placed', 'order.received': 'Goods received', 'password.changed': 'Password changed', 'pin.changed': 'PIN changed', 'points.adjusted': 'Points adjusted', 'profile.changed': 'Own details changed',
  'price.changed': 'Price changed', 'prices.changed': 'Prices changed', 'product.added': 'Product added', 'product.changed': 'Product changed', 'reader.removed': 'RFID reader removed', 'reader.added': 'RFID reader added', 'reader.changed': 'RFID reader changed',
  'reader.newkey': 'RFID reader key replaced', 'report.exported': 'Report saved to file', 'rfid.linked': 'Tags linked', 'rfid.added': 'Stock added by tag', 'rfid.status': 'Tag status changed', 'role.added': 'Role added', 'role.changed': 'Role changed',
  'sale.flagged': 'Sale to review', 'sale.return': 'Return', 'sale.reviewed': 'Sale reviewed', 'sale.void': 'Sale voided', 'setting.changed': 'Setting changed', setup: 'Shop set up',
  'shift.difference': 'Drawer did not match', signin: 'Signed in', 'signin.failed': 'Sign-in failed', 'signin.locked': 'Account locked', 'signin.recovery': 'Recovery code used', 'staff.2fa': 'Two-step sign-in reset',
  'staff.added': 'Person added', 'staff.changed': 'Person changed', 'staff.disabled': 'Person disabled', 'staff.enabled': 'Person enabled', 'staff.removed': 'Person removed', 'staff.password': 'New password given', 'staff.pin': 'PIN set', 'staff.rescued': 'Rescued on the server', 'stock.adjusted': 'Stock adjusted',
  'store.added': 'Store added', 'store.changed': 'Store changed', 'supplier.added': 'Supplier added', 'supplier.changed': 'Supplier changed', 'supplier.paid': 'Supplier paid', 'tax.added': 'Tax rate added',
  'tax.changed': 'Tax rate changed', 'till.added': 'Till added', 'till.blocked': 'Till blocked', 'till.code': 'Till set-up code made', 'till.enrolled': 'Till set up', 'till.refused': 'Till record refused',
  'till.retired': 'Till removed', 'transfer.received': 'Transfer received', 'transfer.sent': 'Transfer sent',
}
export const actionName = (code: string) => names[code] ?? code
