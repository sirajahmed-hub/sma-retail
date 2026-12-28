# Retail Plus 2.5 and SMA Retail

The goal is to rebuild Retail Plus for Windows 2.5 (True North Computer Services, 2008) as a browser-based system, and to add bulk RFID reading without losing any of the old ways to identify an item.

This list was made from the Retail Plus 2.5 user guide and from looking at an installed copy. Last updated 19 December 2026.

- [The windows](#the-windows)
- [Ways to identify an item](#ways-to-identify-an-item)
- [Where every column went](#where-every-column-went)
- [What was changed on purpose](#what-was-changed-on-purpose)
- [What is still missing](#what-is-still-missing)
- [Bringing the old data across](#bringing-the-old-data-across)

## The windows

| Retail Plus | SMA Retail |
|---|---|
| POS Station | The till. No display of items: the cashier scans, or types a code or a name. Sold By, Sale Date, Invoice #, Discount, Bill To, Ship To, the sale sheet, Subtotal, Taxes and Total. |
| Find Client | The same window: all columns, Search, Name, Company, Cust No., Phone, Email, Help, Edit, Cancel, OK. The details of the marked client stand beside the list. I-Q-L (invoices, quotes, layaways) is History, because there are no quotes or layaways. |
| Find Item | The same window, with the search at the top instead of the bottom, as in every list: Look For, Photo, Notes, Location, Find By, Cancel, OK. Find By offers Code, Descrip, Dept, Supplier and, new, EPC, and sorts the list by it. |
| Client Entry | The same window, at the till and in the office. Price level, discount, points and tax can be changed only with the right to do so. |
| Clients and Suppliers | Browse, Detail, History and Options, with flags, labels, envelopes and statements |
| Inventory | Browse, Detail, Sales, Pricing, Ordering, Notes, Matrix, Kit and Special, and a new EPC tab with every single piece. Also new: photos in the list, how many were sold and are left, Check stock by any code, and Import from a CSV file with pictures. |
| New Item Entry | The same window, with the calculator and Calculate Margin. Suggest A SKU and Suggest A Price were taken out on request |
| Orders | Browse, Order Sheet and Customer Orders. Blank, 1 Week Of Stock, 2 Weeks, Reorder Points and Monthly Sales. Post Order and Post Shipment. |
| Invoices | Browse, Detail and Payment. Stat, Head, Penalty, refunds and "Distribute this payment". |
| Reports, staff, set-up | Reports, Admin |

## Ways to identify an item

All of them work in the SKU box at the till. SKU is the name this system uses for the stock code.

| Way | State |
|---|---|
| Stock code, typed or scanned | Works |
| Code 39 barcode, with or without its start and stop stars | Works. Labels can be printed in Code 39 too. |
| Type 2 random-weight barcode, 12 digits or 13 with a leading 0 | Works. The price on the label is charged exactly. |
| Serial number | Works |
| EAN, UPC and Code 128 barcodes | Works |
| Description, department or supplier, from Find Item | Works |
| EPC, one tag at a time or many at once | New |

## Where every column went

"Worked out" means the figure is not typed or stored a second time. It is added up from the sales, the stock or the payments, so it cannot disagree with them.

### Inventory (`TSTINV.DBF`, `TSTTRANS.DBF`, `DEPT.DBF`, `CATEGORY.DBF`)

| Columns | Now |
|---|---|
| PROD, PLU, BSIZE | Description, stock code, size. Each size or colour is a row of its own. |
| DEPT, CATEGORY | Department and category, as two separate lists |
| ITEMTYPE | Item type |
| PKG | Case quantity |
| LASTCOST, AVGCOST | Cost and average cost. The average is worked out, with shipping included. |
| UNITPRICE1 to UNITPRICE4 | Regular price and levels 2 to 4 |
| PRICEBRK1 to PRICEBRK3 | The quantities that earn levels 2 to 4 |
| MARGIN | Worked out from the price and the cost |
| SALEPRICE, SALESTART, SALEEND | Sale price with its first and last day |
| BONUSBUY, BONUSGET, TWOFORONE | Bonus pricing |
| YTDTOTAL, YTDGROSS, LASTYR_TOT, LASTYR, WEEKLY, the twelve monthly volumes and grosses | Worked out from the sales |
| ONHAND, B4YREND | Stock for each store, with every change kept |
| ONORDER, ORDATE, LASTSHIP, RECVD, BACKORD | Worked out from the orders, shipments and customer orders |
| BASTOCK, ROP, ROQ | Base stock, reorder point, reorder quantity |
| SUPPLIER, SUPLIST | Any number of suppliers in order of preference, each with its own stock code and price |
| SUBCODE, TAGALONG, PARENT | Substitute, tag along, and the case an item comes from |
| BINLOC, PICPATH, SHIPWEIGHT, LASTUPD | Location, photo, shipping weight, last update |
| COMMISSION, MAXCOMM, COMMTYPE | Commission and how it is worked out |
| TX1, TX2 | The tax of the item, and whether it is Tax 1 or Tax 2 |
| SALESMSG, INVOICEMSG, NOTES | Message for the cashier, message on the receipt, notes |
| KIT, MATRIX | Kit contents, and sizes and colours, as rows of their own |
| SERNO | One row for each piece |
| PRTFLAG | The tick box in front of each line of Browse, and the Select menu (an X and "Flags" in Retail Plus). The word flag is kept for the RFID flags 0, 1 and 2. |
| *not there* | **EPC, one for each piece** |

### Clients and suppliers (`CLIENTS.DBF`, `SUPPLIER.DBF`)

| Columns | Now |
|---|---|
| FNAME, LNAME, TITLE, COMPANY | First name, last name, title, company |
| ADDR1, ADDR2, CITY, STATE, ZIP, COUNTRY | The same |
| WORKPHONE, EXT, FAX, HOMEPHONE | Phone, extension, fax, mobile |
| EMAIL, WEBSITE, BIRTHDAY, CLIENTTYPE, PICPATH, NOTES, SHIPTO | The same |
| CUSTNO, ACCTNO | Customer number and account number |
| LMAIL, LPURCHASE | Last mailing and last purchase, filled in by the system |
| POINTS, PRICELEVEL, DISCOUNT, EXEMPTTAX1, EXEMPTTAX2 | The same, and used by the till |
| CREDIT, BALANCE | Credit limit, and a balance worked out from the invoices and payments |
| EXPIRY | Expiry of the customer card |
| PR | The flag |

### Sales (`SALES001.DBF`, `TOTAL001.DBF`)

| Columns | Now |
|---|---|
| SALEDATE, SALESTIME, STAFF, INVNO, CLIENT, CUSTNO | On the sale |
| PLU, PROD, QTY, PRICE, DISCOUNT, TOTAL, COGS, DEPT, TAX1, TAX2 | On the sale line, together with the EPC or serial number of the piece |
| MOP, SALESTATUS | Payments, and whether it is a sale, a return or void |
| CH2 | The second charge is an item of the type SHIPPING or SERVICE |
| TENDERED, PAYIN, PAYOUT, the R_ totals, NOTAXSALE, NOTAX1SALE, NOTAX2SALE, CUSTCOUNT, AVGSALE | Reports, worked out from the sales |
| R_LAYAWAY, BOTLRETURN | Not there. See [what is missing](#what-is-still-missing). |

### Invoices (`INVOICES.DBF`)

| Columns | Now |
|---|---|
| FNAME, LNAME, COMPANY, CUSTNO, ACCTNO, INV_NO, INV_DATE, SALESPER | On the invoice |
| TOTAL, DISCOUNTED, RTAX1, RTAX2 | Worked out from the sale |
| BALANCE, LASTPAID, LASTAMT, PENALTY | Worked out from the payments and late charges |
| BILLTO, SHIPTO, NOTES | Kept as they were on the day of the sale |
| CHRG2, CHRGTAX, RCH2, CHG2TAXED | The second charge is an item on the sale, with its own tax |
| DOCTYPE | Sale or return. Quotes and layaways are not there. |
| PRTFLAG | The flag |

### Orders (`PO.DBF`, `BACKORD.DBF`)

| Columns | Now |
|---|---|
| ORDQTY, PLU, PROD, BSIZE, PKG, LASTCOST, ORDERCOST, RECVD, DEPT, SUPPLIER, REORDERNO | On the order sheet |
| BASTOCK, ONHAND, ONORDER, LASTSHIP, BKORDER, ROP, ROQ, LASTYR, AVSALE | On the order sheet, worked out when it is opened |
| ORMON, HALF, OQITEMS, WASREAD, SREAD, PRTFLAG | Only helped the old program to fill in its file. Not needed. |
| MATRIX, SUPLIST | Each size is a line. The suppliers are with the item. |
| NAME, COMPANY, PHONE, ORDATE, SOLDBY, INVOICE, CUSTNO, PROD, PLU, BSIZE, UNITPRICE, QTY, PAID | Customer Orders |

### Staff and set-up (`STAFF.DBF`, `USERS.DBF`, `SETUP.DBF`, `NUMBERS.DBF`, `PRNT.DBF`)

| Columns | Now |
|---|---|
| USERNAM, P_WORD, PRV, PWCHANGE | Staff and roles. Passwords are stored as hashes, not as text. |
| FROM_DATE, TO_DATE, FROM_TIME, TO_TIME, HOURS, SALES, COMMISSION | Hours worked, and the staff report |
| COMPANY, ADDR1, ADDR2, CITY, STATE, ZIP, COUNTRY, PHONE, FAX, VATREG, LOC | Admin, Stores, for each store |
| TAX1NAME, TAX1, TAX2NAME, TAX2, VAT, INCTAX1, INCTAX2 | Admin, Sales tax, and "Shelf prices already include tax" |
| PENRATE, GRACE | Admin, Settings: late charge, and days before an invoice is late |
| The DP_ columns | Reward points, in Admin, Settings |
| MINIMUM_COI, UPCWEIGHT, TIMECLOCK, STAFF_ID | Cash rounding, scale labels, hours worked. A sign-in is always needed. |
| INVOICE, LASTINVNO, LASTCUSTNO, LAST_PO | Numbers are given by the system |
| PRNT.LINE | The header and footer of invoices, and the header of orders |
| GIFTCARDMAX | Not there |

## What was changed on purpose

| Retail Plus | SMA Retail |
|---|---|
| Reindex, Rebuild and Pack the files | Not needed. There is one database and the server looks after it. |
| Delete an invoice | Delete takes it off the list, puts the goods back into stock and clears the debt. The record stays and is shown with Select, "Show only deleted". |
| Delete an item or a client | It is switched off, so old sales keep their names. It can be put back. |
| Two items can have the same stock code | Refused |
| Totals are typed or stored | Worked out |
| Anyone can open the data files over the network | Only the server touches the data, and it checks who is asking |
| Credit limit 0 | Means no buying on credit |
| Selling stops when the network is down | The till goes on and sends its sales later |
| One item has Tax 1, Tax 2 or both | One item has one tax rate, marked Tax 1 or Tax 2 |

## What is still missing

- Quotes and layaways
- Gift cards and gift certificates
- Trade-ins and bottle returns
- Selling something that is not in the list ("unknown item")
- Foreign currency
- A link to a card machine (X-Charge). Cards are recorded by hand.
- Pole display and slip printer
- Import of clients
- QuickBooks link

## Bringing the old data across

Items can be imported from a CSV file (Inventory, Import). Reading the files of Retail Plus directly is not there yet. Before that can run, these need an answer:

- In `TSTINV11.xls` two stock codes are each used by two items: `9988776654321130` and `9988776654321140`.
- Some items have a quantity below zero.
- The sheet has one EPC for an item even when there are many pieces. Each piece needs its own.
