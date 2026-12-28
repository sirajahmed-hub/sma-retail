# SMA Retail

A shop management system: selling, inventory, clients, suppliers, orders, invoices, offers, light finance, reports and RFID.
The office and the till are one web app. The till keeps selling without a connection and sends its sales when the connection returns.

It is a browser-based rebuild of Retail Plus for Windows 2.5, with bulk RFID reading added. [RETAIL-PLUS-PARITY.md](RETAIL-PLUS-PARITY.md) lists what it has from Retail Plus and what is still missing.

- [The database](#the-database)
- [Try the demo](#try-the-demo)
- [Set up a real shop](#set-up-a-real-shop)
- [Put it on a server](#put-it-on-a-server)
- [Finding an item](#finding-an-item)
- [Checking stock](#checking-stock)
- [Adding stock](#adding-stock)
- [Importing items from Excel](#importing-items-from-excel)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [RFID](#rfid)
- [Backups](#backups)
- [Restoring a backup](#restoring-a-backup)
- [Locked out](#locked-out)
- [Security](#security)
- [For developers](#for-developers)

## The database

The data is in SQL Server, version 2016 or later. The free SQL Server Express is enough: each database can hold up to 10 GB.

1. Install [SQL Server Express](https://www.microsoft.com/sql-server/sql-server-downloads) on the same computer, with the instance name `SQLEXPRESS` that it suggests.
2. Nothing else is needed. The program makes its database, `SmaRetail`, the first time it starts, as the Windows user who runs it.

On a computer with little free memory, SQL Server gives its memory back to Windows and can then stop for several seconds while it asks for it again. Give it a fixed share, in SQL Server Management Studio:

```sql
EXEC sp_configure 'show advanced options', 1; RECONFIGURE;
EXEC sp_configure 'min server memory (MB)', 512;
EXEC sp_configure 'max server memory (MB)', 1024; RECONFIGURE;
```

The connection is in `server/appsettings.json`, under `ConnectionStrings`, `SmaRetail`. It signs in with Windows, so there is no password in the file. To look at the data, use SQL Server Management Studio and connect to `.\SQLEXPRESS`. Change data through the app only.

**Moving from the older version**, which kept its data in the file `smaretail.db`: stop the server, and run this once before starting the new one. It copies every row, compares them, and only reads the old file.

```powershell
cd tools/move-from-sqlite
dotnet run -c Release -- "..\..\server\shop-data\smaretail.db" "Server=.\SQLEXPRESS;Database=SmaRetail;Integrated Security=true;Encrypt=true;TrustServerCertificate=true"
```

## Try the demo

You need the .NET 10 SDK and SQL Server Express (see [The database](#the-database)).

```powershell
cd server
dotnet run -- --demo
```

On the shop's own computer, double-click **Start SMA Retail.cmd** instead. It starts the server and opens the page. Keep its window open while you work.

Open <http://localhost:5280>. The first start takes about a minute, because it makes four weeks of sales for two stores.

The sign-ins are in `server/shop-data/demo-logins.txt`. They are random and different each time a demo is made. The till is at <http://localhost:5280/till> and asks for a set-up code from the same file. Each code works once.

To start again, stop the server, delete `server/shop-data`, and delete the database `SmaRetail` in SQL Server Management Studio. Or start it with another database: `dotnet run -- --Database SmaRetailDemo2 --demo`.

**One browser holds one sign-in.** Signing in at the till signs the office out in that browser. To use both on one computer, use two browsers or a private window.

**Trying every till in one browser:** in the office open Admin, Tills, press a till, then **Set up**, and type its code at `/till`. Do the same for the next till. From then on the till page asks **Which till are you opening?** Pick one and sign in as someone from that store. **Change till** on the sign-in page goes back to the list. A till is only ever one device, so a till you take over this way stops on the device that had it.

## Set up a real shop

1. Start the server without `--demo`, with no `shop-data` folder and no `SmaRetail` database yet.
2. The server prints a setup code and also writes it to `shop-data/setup-code.txt`. Open the page and type it. This stops anyone else from claiming a new shop.
3. Enter the shop, the first store with its time zone, the sales tax rate, and the admin's account. Type 0 if you do not charge tax. Nothing can be sold without a rate.
4. The admin turns on two-step sign-in with an authenticator app. Keep the recovery codes away from the computer.
5. The home page lists what is left: products, stock, staff and a till.

**Adding a till:** a till runs on its own computer, so the office has no button that opens it. In the office open Admin, Tills, and make a till. The window shows the address to open on the selling computer, and the code to type there. For the address to be there, see [A second computer in the shop](#a-second-computer-in-the-shop). That browser remembers its till, and shows its name and store on the sign-in page, at the top of the screen and in the tab's title. In Chrome or Edge, install the page as an app so it opens in its own window.

## Put it on a server

```powershell
cd server
dotnet publish -c Release -o C:\SmaRetail
```

Edit `appsettings.json` in that folder:

| Setting | Meaning |
|---|---|
| `AllowedHosts` | The address people use, such as `shop.example.com`. Any other name is refused. Separate several with `;`. |
| `ConnectionStrings:SmaRetail` | Where the SQL Server is. See [The database](#the-database). |
| `Database` | Another name for the database, if not the one in the connection. |
| `DataDir` | Where the keys and backups are kept. The default is `shop-data` beside the program. |
| `Urls` | The address the program listens on. The default is `http://localhost:5280`. IIS ignores it. |
| `SignInsPerMinute` | Sign-in tries allowed each minute from one address. The default is 20. |
| `Handhelds` | An address for the C72 app on the shop's own network, such as `https://*:5443`. Empty means off, which is the default. See [The C72 app](#the-c72-app). |

The program refuses plain HTTP from any other computer, and there is no setting to turn that off. Something in front of it must provide HTTPS. Only the C72 app does without that, see [The C72 app](#the-c72-app).

### A second computer in the shop

For a computer on the same network, the address of the setting `Handhelds` works in a browser too, such as `https://192.168.1.10:5443`. The program reads its addresses when it starts, so start it again after a network cable was plugged in. Port 5443 has to be open in the Windows firewall, see [The C72 app](#the-c72-app). The program made that certificate itself, so the browser of the other computer warns about it once. The connection is encrypted all the same. For lasting use, give the program a real certificate in one of these ways:

**With IIS:** install the .NET 10 Hosting Bundle, create a site that points to the folder, and add an HTTPS binding with a certificate. Use one worker process. Give the application pool's account permission to change the data folder, and to use the database: in SQL Server Management Studio make an empty database `SmaRetail`, add a login for `IIS APPPOOL\<the pool's name>`, and make it `db_owner` of that database. In the pool's advanced settings, set the start mode to AlwaysRunning and the idle time-out to 0, or the daily backup will not run while the site sleeps.

**With Caddy on the same computer:** Caddy gets the certificate by itself. Keep the program running as a service.

```
shop.example.com {
    reverse_proxy localhost:5280
}
```

The proxy must be on the same computer as the program. Otherwise the program does not trust what it says about HTTPS.

SQL Server can be on another computer. Then `Server=` in the connection is that computer's name, its certificate should be a real one (remove `TrustServerCertificate=true`), and the backup folder must be one that both computers can write to.

### The till as a desktop program

`SMA Retail Till.exe` opens the till in a window of its own, without a browser's bars. Make it on the shop's computer, with SMA Retail running and Node installed:

```
node desktop/build-till.mjs
```

- **On the shop's computer**, a double-click also starts SMA Retail when it is off. Its black window has to stay open. The file finds the program by its folder, so make it again when that folder moves.
- **On another Windows 10 or 11 computer** in the shop's network, copy the file there. It only talks to the computer it was made for, by its certificate, so there is no warning to click away. Port 5443 has to be open in the Windows firewall of the shop's computer. If nothing answers, it asks for the address.
- **The first time** it asks for a set-up code: Admin, Tills, press the till, **Set up**. A till works in one place at a time, so finish the open sale in the browser before you move the till to the program.
- Without a connection it goes on selling, as the till in the browser does.

It needs Microsoft Edge or Chrome, and keeps its own sign-in, apart from the browser's. The file is not signed, so Windows can ask before it runs on another computer. It holds your shop's addresses: git leaves it out, and it should not be shared outside the shop.

## Your own account

Everyone can change their own name, phone, PIN and password.

- **At the till:** press your name at the top right, then **Change PIN** or **Change password**. **Log out**, beside it, is also the F12 key. If a shift is open or a sale is not finished, it tells you first. An unfinished sale stays on the till. After five minutes with nobody there, the till logs out by itself.
- **In the office:** press **Change password** at the bottom left, or your name above it.

Changing a PIN or password needs the old one and a connection. Your user name, staff number, role and store are changed by whoever manages staff, in Admin, Staff. There an admin also sets how many cashiers there can be, up to 99,999.

Each person signs in only at tills of their own store. Admins, who have no single store, can use any till.

### Passwords of other people

In Admin, Staff, an admin presses **Change password** beside a person, or **Change PIN** for a cashier. The old one is not needed, so this also helps someone who forgot it or was locked out after wrong tries. They are signed out everywhere, and the change is in the audit log, without the password itself. Unless you take the tick off, they choose a password of their own the first time they sign in with it.

**Add a person** asks for these at once: a till PIN for someone who only sells, a password for someone who works in the office. Cashiers have no password, because they sign in at the till with their staff number and PIN.

## Stores

**Add a store** is at the top of every office page, for people who may change settings and work across all stores. Then add its till in Admin, Tills, and its staff in Admin, Staff.

## The windows

Inventory, Clients, Suppliers, Orders and Invoices work like the windows of Retail Plus. Each has a row of tools at the top and a **Browse** tab with every record.

- Click a heading to sort by it. Type in **Look For**, and choose with **Find By** what to look in. That column comes to the front, and the list is sorted by it with the blanks last. **Anything** puts the list back.
- Rows are selected as in Excel, and every selected row is yellow. A click selects one row. Shift and a click, or Shift and an arrow key, selects all rows in between, also over several pages. Ctrl and a click, or the box in front of a row, adds one. The box above them all, or Ctrl+A, selects the rows of the page that is open, and what is selected on other pages stays. **Select all** under the list selects everything found on every page, up to 5,000 when the list shows only some. A plain click starts again. The number selected is under the list. Deleting, labels, price changes and printing use the selected rows. They are kept on the server and are the same for everybody who uses the shop.
- Enter or a double-click opens the record in the other tabs. Change it there and press **Save**.
- **Split** shows the list twice, to look at two places in it.
- **Del** switches a record off. It stays on record and can be put back. A deleted item has no stock and no tags any more.
- **Close** goes from an open record back to the list, and from the list to Home.

**New** in Inventory opens New Item Entry. Four fields are enough: SKU, description, price and how many are in stock. The SKU box shows an example of how to write one: brand, item and size, such as `SAB-SHAMI-720`. Any code of up to 40 characters is taken, and without one the system makes it. If there is stock, it asks for the EPC of every piece, and does not save before they are all there. It needs the right to change products, because it sets a price. The **EPC** tab shows every single piece of an item with its own EPC.

**Del** in Inventory deletes the selected items, up to 500 at a time. Clients and suppliers work the same way. An item is one record for all stores, so deleting it takes it away from every store. When any store still has stock of it, the window says how much and where, and asks for a tick before it deletes. Its stock becomes 0 in every store and its tags become free, so the same tags can go on other items. What was sold keeps its tags, and all sales and stock movements stay on record. An item that is on its way to another store has to be received there first. It comes back in two ways: press **Select**, then "Show only deleted", select them and press **Put back**; or upload a list with it in **Import**. Then it takes the details of the list, and its pieces go in after their EPCs are read.

**Delete** in Invoices takes the selected invoices off the list. The goods go back into stock and the client no longer owes the money. If something was paid on it, refund that first. The record stays in the database: press **Select**, then "Show only deleted". It needs the right to void.

**Stock** shows how many are left in each store, and has counts, transfers, RFID and old and new stock. Every long list in the office comes in pages of 10, with the count and the page numbers below. Only documents, such as a receipt, an invoice or an order sheet, show all their lines. A printed report is always complete.

**Figures update by themselves.** Home, Inventory, Check stock, Stock, Sales and Invoices follow every sale and every change to the stock within about three seconds, without reloading the page. A page in a hidden tab catches up when it is looked at. This does not count as someone being at work: the office still signs out after 30 minutes without use.

**Notices**, the bell at the top of every office page, lists what needs someone now:

| Notice | When |
|---|---|
| Not paid | An item went past a door reader without being paid. It also sounds the alarm. |
| None left, Critical, Low | Nothing left, fewer than 3, fewer than 10. An item with its own reorder level is also low at that level. |
| High | More than 500 in one store. |
| Expired, Expires soon | Past the date, or within 30 days of it. |
| Older left behind | Newer pieces were sold while older ones stayed on the shelf. |

The three numbers are in Admin, Settings. A new notice is also said in a message on the screen. Each person sees only what their role may see.

**Margin** is what is left of a price after the tax inside it and the cost. A price of 220 with 18% tax is 186.44 without it; at a cost of 180 the margin is 3.45%, as in the profit reports. **Set by margin** works out a price that leaves that margin after the tax. A margin below zero is shown in red.

## Finding an item

Every item has three codes:

| Code | What it is |
|---|---|
| **SKU** | The shop's own code for the item, such as `DWN-NUG-270`. Each size or colour has its own. Retail Plus calls it the stock code. |
| **Barcode** | What the scanner reads. Without one, the SKU is printed as the barcode. |
| **EPC** | One for every single piece, for the RFID reader. |

Lists of items have a **Find by** choice: SKU, Barcode, Description, Dept, Supplier or EPC. Part of a word or number is enough. EPC also finds serial numbers. What you choose comes to the front and sorts the list, before anything is typed.

What begins with the typed letters comes alone: `sa` gives Sabroso and Safeguard, not every item with "sa" in the middle. Only when no name begins with it do the other words count, so `sauce` finds Ranch Sauce. Every search at the till and in the office works like this: items, stock, EPCs, clients, suppliers, orders, invoices and staff. For people the first name, the last name and the company count alike. Only the activity log always shows everything with the text in it.

The till shows no display of items. Type a name and press Enter, or press F2, for the **Find Item** window. Its one box looks in names, SKUs, barcodes, departments, suppliers and EPCs. The marked item is shown under the list with its picture, price, stock and place.

**With a barcode scanner.** Any USB scanner works that types like a keyboard, which is how they come. Nothing has to be set up, also when it presses no Enter after the number. A barcode holds only its number. The system finds the item by it:

| Where you scan | What happens |
|---|---|
| The till | The item goes into the sale, one more for each scan |
| Find Item at the till | The item is shown and not sold. Enter adds it |
| Any page of the office | A window shows the item: picture, price, codes, and how many were added, sold and are left |
| A box that asks for an item, such as in Add stock | The item is chosen |

A scan never lands in a box for an amount, and never presses a button.

**Find Client** (F5, then F2) lists every client with all columns, and shows everything about the marked one beside the list. F5 to F9 choose what to search in: Name, Company, Cust No., Phone or Email. F10 is Edit, F2 History, F3 New.

**Item detail** shows the EPC of the piece on the line. When no tag was read, that is the next EPC in stock, which the sale then takes. The bin beside an EPC takes exactly that piece off the sale, and the quantity goes down by one.

**New version:** F5 is the Clients key at the till, so it does not reload the page. When the server has a new version, an **Update** button appears at the top of the till and in the office menu. Ctrl+F5 reloads too.

The **SKU** box at the till takes every code: SKU, barcode (Code 39, Code 128, EAN, UPC), scale label, serial number and EPC. Type `3*` before a code for three of them.

**Receipts** end with their number as a barcode. Scan it into the SKU box at the till and that receipt opens, to print it again or to take items back. In the office, **Sales** has **Print** and **Download** (a PDF as wide as the paper roll) for every receipt. These say that they are a copy.

**Printing barcodes.** In Inventory select the items and press **Print**, **Barcode labels**. Each label has the name, the barcode, its number and the SKU. Choose an A4 sheet to cut out, with 30 labels on a page, or a label printer with 50 × 28 mm labels, Code 128 or Code 39, and how many: 1 for each product, as many as are in stock, or a number of your own for each. The price is only on them when you tick **Print the price too**. An item without a barcode gets its SKU as the barcode. At the till the scanner types the code into the SKU box.

**Scale labels** are the 12 or 13 digit barcodes a shop scale prints, starting with 2. The five digits after the 2 are the SKU, so give the item a five-digit SKU and tick "Sold by weight or length". The till charges the price on the label and works out the weight. Admin, Settings has a switch for scales that print whole rupees.

## Checking stock

Open Inventory and press **Check stock**. Scan or type a SKU, a barcode or an EPC. The window shows how many pieces were added, how many were sold, and how many are left, in each store. It stays ready for the next scan. Part of a code or a name works too.

- **Sold** leaves out what was returned and sales that were voided.
- **Taken out** is everything else that left: damage, counts, and what was sent to another store.
- An EPC also tells about that one piece: in stock, sold, or missing.

The list in Inventory has the same figures in its columns **Sold** and **In Stock**.

## Adding stock

The stock keeper does this, and so can a manager or an admin. A cashier cannot.

| The items | Where |
|---|---|
| Came on a supplier order | Orders, choose the order, **Post Shipment** |
| Came without an order, and you know how many | Stock, **Add stock**, or Inventory, Detail, **Add stock** |
| Came without an order, and the tags should be counted | Stock, **Add stock with tags** |
| Are in stock already, without EPCs | Inventory, EPC, **Give EPCs** |

Type 50 and the window shows 50 lines, one for the EPC of each piece. **Read its tag** is chosen: read the tags, and each EPC takes the next line. It saves when no line is empty. Choose **New, from the system** for pieces that have no tag yet; the system then gives them EPCs to write on tags. Up to 2,000 pieces go in at a time. Goods sold by weight have no EPCs.

**EPCs from a file.** **Upload a file** takes a TXT or CSV with one EPC on each line, as a handheld saves it. Other columns in the file do no harm.

**Duplicates.** An EPC belongs to one piece. If a tag that is read, typed or in a file belongs to another piece already, the window says "Duplicate EPC", names what has it, and leaves it out.

Items that have serial numbers need one for each piece. Type the first and press **Number the rest in order** if they follow on.

Products with an expiry date always go through a supplier order, so the date is recorded.

**Less than the system says?** Inventory, Detail, **Reduce stock** takes pieces off, with a reason that is kept on record. The tags of those pieces become free for other items. When all pieces leave, that is every tag of the item in this store. When some stay, the window asks which ones leave: read their tags, or choose them from the list. If nobody knows, for example after a theft, tick **I do not know which ones** and count the item later.

### Importing items from Excel

In Inventory, press **Import**. Choose a CSV file, and the pictures of the items if you have them. A picture is matched by its name: `DWN-NUG-270.jpg` belongs to the SKU `DWN-NUG-270`. It can be a JPG, PNG or WebP of at most 5 KB, which is about 150 × 150 pixels; a bigger one is not taken. The window names the items that get a picture, and the pictures that fit no item. An item that has a picture already keeps it. The window shows what it found and what is wrong before anything is saved. Only a thumbnail of each picture is kept, 96 pixels and about 2 KB, never more than 5 KB.

Only **Description** and **Price** are needed. The other columns are SKU, Barcode, EPC, Department, Category, Size, Unit, Cost, Stock, Reorder point, Supplier, Tax, Location and Picture. Lines with the same description and different sizes become one item. A department that does not exist yet is made.

**The EPC column.** Every piece in stock needs its EPC. Write them in one cell with a space between them, or use one line for each piece with the same SKU. Leave the cell empty if you do not have them, then:

1. Upload the list. It says how many pieces have no EPC yet.
2. Choose the store. A reader on the network shows only at its own store.
3. Press **Read the EPCs**. It shows one item, with its picture.
4. Put the pieces of that item near the reader, and nothing else, and press **Start**. It counts them: 12 of 20. Press **Stop** when all are read.
5. Press **Add it, then the next**. That item is saved, and the next one shows.

You can stop at any time; what was added stays. Open the same list again to go on: it starts at the first item that has no stock yet. If fewer pieces came, press **Only 18 came**.

**Two people at once.** Two people can work through the same list at two computers, each with their own reader or antenna. Each opens the list and presses **Read the EPCs**. The system gives them different items, shows who is reading what, and adds no item twice. Keep the two readers a few metres apart and their range low, 20 dBm or less, or each also reads the other's tags. For a second computer see [A second computer in the shop](#a-second-computer-in-the-shop).

**Items that are there already.** An item that has stock in this store already is left out, unless the list names new EPCs for it. If the list brings more pieces, tick **These are more pieces**. Then its stock in the list is added to what is there, with the new EPCs. Their price and name stay as they are. A list whose EPCs are all in the inventory already is not added twice. Goods sold loose are not added again; use **Add stock** for them.

`sample-items` holds an example: `30-items-20-stock.csv`, 30 items with every detail, 20 of each in stock, and a picture for each. Their EPC column is empty, because the EPCs have to come from the real tags. They are real products sold in Pakistan, with the barcodes of the real packs and real photos on plain white. `PICTURE-CREDITS.md` says who took each photo; it must stay with the pictures. The prices are estimates.

### From an EPC to a tag

An EPC given by the system is only a number until it is on a tag. **Download the list**, shown after saving and in Stock, RFID, EPC list, gives a file for a label printer. Or write them one by one with **Write tags** in [the C72 app](#the-c72-app). If a piece already has a tag, open its line in the EPC list and read that tag: its EPC takes the place of the given one. The list marks those that are "Not on a tag yet".

## Keyboard shortcuts

| Key | Office | Till |
|---|---|---|
| F2 | Search on this page (so does /) | Find Item |
| F3 | | Credits: discount, coupon, return, offers |
| F4 | | Pay |
| F5 | | Clients: find, new, edit, ship to, history. |
| F6 | | Delete the chosen line |
| F9 | | Save the sale for later, or recall one |
| F10 | | Drawer: open shift, cash in or out, close shift |
| F11 | | Special: item detail, void, recall, receipts, orders, taxes, RFID, staff |
| F12 | | Log out, or back from a row of keys |
| Up and down | Choose a row | Choose a line |
| Alt and < or > | Tab before, next tab | |
| Alt and 1 to 9 | Pages in the menu, from the top | |
| ? | Show the list | |

The same keys are buttons along the bottom of the till.

## RFID

Pieces get an EPC when stock is added (see [Adding stock](#adding-stock)). For tags that are already on the items, there are three ways. Read one product at a time, with other untagged stock out of reach: a handheld can read many tags at once, and each new tag goes to the product on the screen.

| The items | Where |
|---|---|
| Are new, and did not come on an order in the system | Stock, **Add stock with tags**, or Add stock, then **Read the tags**. Each new tag adds one to stock. |
| Are arriving on a supplier order | Orders, choose the order, **Post Shipment**, then the EPC button on the line, and choose **The company tag on it**. |
| Are already in the stock figure | Stock, RFID, **Link tags to stock you have**. The figure does not change. To have the system give the EPCs instead, press **Give EPCs** on the overview. |

**Tags from the company.** When the company has already put tags on the stock, each piece keeps the EPC that is on it and the system makes no new one. The tags can come from a handheld (the Chainway C72 or any other), from an attached reader, or from a file of EPCs saved on the handheld. Type the expiry date and batch first; every piece read after that gets them. With "How many came?" filled in, the window says how many are not read yet.

**Start and Stop.** Nothing is read until you press **Start**, and it goes on until you press **Stop**. The next item does not start by itself. A tag that is read many times counts once.

**Reading range.** An admin sets it for each antenna in Admin, RFID readers, from 3 to 33 dBm. More reads from further away; a counter usually has 20. Under 20 dBm a D2184B has only a setting that it keeps in its own memory, so the system writes that once, when it is changed. A reader that does not go below 20 dBm reads with 20, and the list of readers says so.

**Checking the SKU.** Many makers write the barcode number of the item into the tag. If it is the number of another item here, the tag is refused and the window names that item. **Check tags** in Stock, RFID reads any tags and shows the SKU, flag and expiry date of each, and says which ones are not the item you expect.

### Flags

Every piece has a flag, in the `Flag` column of the `RfidTags` table and in Stock, RFID.

| Flag | Means | Set by |
|---|---|---|
| 1 | On the shelf | Adding the stock, a shelf reader that sees it again, taking it out of the cart |
| 0 | Picked by a customer | A shelf reader that no longer sees it, a trolley reader, the till when it is read into the cart |
| 2 | Sold and paid, with a receipt | The sale |

A piece with flag 1 or 0 that passes an antenna at the **gate** is not paid for. The alarm then sounds in the office and at every till of that store, a lamp and a siren on ports 3 and 4 of the D2184B go on for 10 seconds, and the item is kept in Door alarms until someone marks it as checked. A piece that was sold by SKU or barcode within the last hour, so that nobody read its EPC, goes out without an alarm, and the door then knows which piece it was.

What customers put back somewhere else keeps flag 0. At the end of the day, open the flag 0 list and press **All are back on the shelf**.

### Old and new stock (FIFO)

Stock, **Old and new stock** shows for each item which pieces came in when, when they expire, how many of each were sold and how many are left. If newer pieces were sold while older ones stayed, it says to bring the older ones to the front. Press a line to see the item as a queue: what went first, what to put in front now, and what to keep behind, piece by piece with its EPC, to find it with a handheld. A piece that was sold while older ones were still there is marked "Too early". **Print for the staff** prints the whole list. It is exact for pieces that were read at the till or the door. For pieces sold by barcode only, the oldest are taken as sold.

When new stock is added or a shipment is posted, the window says how many older ones are there already, and whether the new ones go behind them or, when they expire sooner, in front.

From then on:

- items on a counter reader go into the cart
- a sold tag cannot be sold twice
- a return puts the tag back in stock
- counts and transfers can be done by reading tags
- a door reader sounds the alarm when an unpaid item passes it
- a piece past its expiry date is refused at the till

### The app for any Android phone

`handheld/SMA-Retail-Android.apk` opens SMA Retail on any phone or tablet with Android 8 or later. It asks once whether the phone is a **till** or the **office**, and the Back key has a menu to change that. It is not for reading RFID tags with the phone itself: the reader at the counter does that.

Make it on the computer the program runs on, while the program runs with `Handhelds` on (needs JDK 17 and the Android SDK):

```
node handheld/build-phone.mjs
```

The app gets this computer's addresses and the code of the certificate the program made, and talks to no other computer. So make it again when the program moves to another computer. When only the address changes, type the new one in the app. Copy the file to the phone, open it there and allow the installation. The phone has to be on the same network as the computer.

Make a till of its own for each phone in Admin, Tills. A phone that is set up as a till that exists stops that till on its old device. Without a connection an open till goes on selling, but the app cannot be opened again until the connection is back.

`node handheld/phone/tests/run.mjs` checks the part that needs no Android.

### The C72 app

The handheld is switched off for now: the pages do not show it anywhere. To bring it back, set `HANDHELD` to `true` in `web/src/lib/handheld.ts` and build the pages again.

An Android app for the Chainway C72, in the folder `handheld`. Hold the scan key to read, let go to stop.

| In the app | What it does |
|---|---|
| **Add stock** | Reads the tags the company put on new stock. Choose the item, its expiry date and batch, read the carton, save. Each new tag adds one to stock. **Already in stock** links the tags without changing the figure. |
| **Check** | Says what tags are: item, SKU, flag, expiry date. With a barcode, it says how many came in, were sold and are left in each store. |
| **Count stock** | Reads along the shelves into a count. Finish the count on the computer, in Stock, Counts. |
| **Find a piece** | Leads to one piece by its EPC. It beeps faster when it is closer. |
| **Write tags** | Puts the EPCs of the system on blank tags, one at a time, and reads each one back. It refuses a tag that is already on a piece here. |

Staff sign in with their own name and password and see only what their role allows. It needs a connection. If the connection breaks, what was read stays on the screen until it is back.

**Putting it on the C72:** copy `handheld/SMA-Retail-C72.apk` to the handheld over USB, open it there in the file manager and allow the installation.

**Over the shop's Wi-Fi:**

1. Start the program with `--Handhelds https://*:5443`, or put `"Handhelds": "https://*:5443"` in `appsettings.json`.
2. Let Windows allow port 5443 on private networks. In PowerShell as administrator:
   ```powershell
   New-NetFirewallRule -DisplayName "SMA Retail handhelds" -Direction Inbound -Protocol TCP -LocalPort 5443 -Profile Private -Action Allow
   ```
3. On the computer open Admin, RFID readers and press **Connect a C72**. On the handheld, scan the QR code.

The program makes its own certificate for this address. The QR code tells the app which one it is, and the app talks to no other. Give the computer a fixed address in the router, or the code has to be scanned again when the address changes.

**Over a USB cable, for trying it:** turn on USB debugging on the C72, connect it and type this on the computer. Then press **Use the cable** in the app.

```powershell
adb reverse tcp:5280 tcp:5280
```

**Building it:** needs JDK 17 and the Android SDK (platform 34). Put `DeviceAPI_V2.0.3_20260313.aar` from Chainway's SDK in `handheld/app/libs`. It belongs to Chainway and is not in this repository. Then run `gradlew assembleRelease` in `handheld`. The app is signed with the key of the computer that built it, so one built on another computer installs only after the old one is removed.

### Other handheld readers

Use the reader's keyboard mode (on Chainway devices, the Keyboard Emulator app). Set it to send the EPC in hexadecimal followed by Enter. It then types into the till, the counts and the link screen like a barcode scanner.

A handheld with Android types into the page open on its own screen. It must open this system in its own browser, so the system has to be on an HTTPS address the handheld can reach. See [Put it on a server](#put-it-on-a-server).

### The D2184B

The server connects to this reader by itself. Nothing has to be installed, and the reader's own demo program must be closed, because a reader talks to one program at a time.

1. Connect the antennas first, then the power.
2. Connect the reader to the server's computer or network:
   - **Network cable:** a new reader has the address `192.168.0.178`, port `4001`. The computer must have an address that also starts with `192.168.0`, or the reader's address must be changed to fit your network with the program that came with it.
   - **Serial cable:** see in Device Manager, under Ports, which COM port it is.
3. In Admin, RFID readers, press **Connect another device** and choose D2184B. Type the address and give each antenna its place. Only an admin can add, change or remove a reader. Everybody else reads with it as it is.
4. Press **Test the connection**. It says which antennas are connected and how many tags are in front of them.
5. Save. The list shows **Connected**, or what is wrong.

**One reader, several people.** Each antenna has its own place and its own range, for example antenna 1 at till 1, antenna 2 at till 2, antenna 3 at the admin's stock desk and antenna 4 at the gate. Whoever signs in at a till uses the antenna of that till. The list **Who has which antenna** shows who that is now.

**More than 4 antennas.** Admin, RFID readers shows which antennas are in use and which are free. When all are in use, connect another device, as many as you need. A D2184B has 4 antennas, a Chainway U300 has 4 or 8. Each D2184B needs its own address. A new one always has `192.168.0.178`, so change it first, with only that reader connected: open `http://192.168.0.178` in the browser, sign in as the maker's paper says, change the IP address, save, and switch the reader off and on. The page suggests the next free address. A till can have antennas of several readers.

When two counters stand close and both antennas of one reader hear the same item, it goes to the counter that hears it best and stays there. This does not work between two readers, so set counters to 20 dBm or less. Keep the gate antenna away from the counters, because it warns about everything unpaid that it can read.

What an antenna is for:

- **A till:** its tags go into the cart. A piece that was returned or taken out of the cart is not added again by itself while it still lies there. **Add all items on the reader**, on the empty cart and in the RFID window (F8), adds everything the reader sees.
- **Stock desk:** its tags go to the stock pages.
- **Shelf:** a piece it has not seen for 20 seconds gets flag 0, and flag 1 again when it is back. This needs a D2184B.
- **Trolley:** what it reads gets flag 0.
- **Gate alarm:** a piece with flag 1 or 0 is not paid for and starts the alarm. Flag 2 goes out in silence.

**The alarm port of the D2184B.** Its protocol knows four ports. 1 and 2 (GPIO1, GPIO2) can only be read. 3 and 4 (GPIO3, GPIO4) can be switched. The alarm switches both, so a lamp can hang on port 3 and a siren on port 4. You can also choose only one of them, or none. The maker says a reader has one relay, or two when it was ordered so. On the shop's own reader both ports click. After saving, press **Test the alarm** and listen for the click. The relay is only a switch, so the siren needs its own 12 V or 24 V supply. The numbers of the pins inside the round plug are not in the maker's open papers. They are not those of the U300.

**The beep.** The computer beeps once for each bulk read, however many tags are in it. A browser plays sound only after the first click on the page. The D2184B has a beeper of its own, which cannot do that: it beeps for every tag or after every round, again and again. It is off for a new reader, and can be switched on in the reader's window.

**Taking a reader out.** Press **Remove** beside it. Stock, EPCs and old door alarms stay. To use it at another store, remove it and connect it there. A till reads only pieces that are in the stock of its own store, and says so when it leaves tags out.

An unplugged reader is tried again until it answers.

The connection follows the maker's protocol document, version 3.1. The shop's own D2184B, firmware 6.9, reads tags with it over a network cable at one antenna. Its alarm ports switch and its beeper can be set. Several antennas at once and a real siren were not tried on it yet, only against a program that answers the way that document says.

### Other fixed readers

In Admin, RFID readers, press **Connect another device** and choose "Chainway U300" or "Another reader". Give each antenna its place. Its key is shown once. The reader, or a small program beside it, sends what it reads:

```
POST /api/rfid/reads
X-Reader-Key: <the key>
Content-Type: application/json

{ "reads": [ { "epc": "E28011700000020A1B2C3D4E", "antenna": 1, "rssi": -52 } ] }
```

`antenna` is the number of the antenna. Without it, the read counts for the first one. When the answer has `"alarm": true`, something unpaid is at the gate, and the sender switches on the siren. On the U300 that is No. 19 (O2) for the yellow light of the alarm lamp, or No. 20 (O4) for its buzzer.

Readers that only offer an Android SDK, such as Chainway's fixed readers, need a small Android app that forwards their reads to this address. That app is not part of this project.

### Trying it without a reader

This needs Node.

**A pretend D2184B:** it answers like the reader does, with the EPCs you give it in front of its first antenna. Connect a D2184B in the office with the address `127.0.0.1:4001`. Type an EPC and Enter to lay a tag down or take it away again. Type `4:` before the EPC for antenna 4.

```powershell
node tools/d2184-sim.mjs 534D41000000310000000001
```

**A reader that sends by itself:**

```powershell
$env:RFID_READER_KEY = '<the key>'
node tools/rfid-sim.mjs --every 1 E28011700000020A1B2C3D4E
```

## Backups

SQL Server makes a backup every day, and it is checked after it is written. The office shows them in Admin, Backups, and can make one at any time.

**They are on the same computer as the shop's data.** Copy `shop-data/backups` to another disk or computer regularly. A backup holds customer names and sales, so keep the copies private.

## Restoring a backup

1. Stop the server. With IIS, stop the application pool.
2. In the program's folder, run:

   ```powershell
   .\SmaRetail.Server.exe --restore C:\path\to\smaretail-20261219-084209.bak
   ```

   From the source folder instead: `cd server`, then `dotnet run -- --restore C:\path\to\the-backup.bak`
3. Start the server.

The database that was there is kept in SQL Server, as `SmaRetail before` and the time. Sales made after the backup are only in there. Delete it when you no longer need it.

This needs a Windows user who may make databases in SQL Server. The person who installed it may.

**On a different computer**, two-step sign-in no longer accepts the phone's codes, because the keys are tied to the old computer. Recovery codes still work. To link the phones again:

1. Run the [rescue command](#locked-out) for the admin, sign in, and set up two-step sign-in again.
2. For anyone else who uses it, open Admin, Staff, choose the person, and press "Reset two-step sign-in". They set it up again when they sign in.

## Locked out

If nobody can sign in, run this on the server's own computer, with the server stopped:

```powershell
.\SmaRetail.Server.exe --rescue admin
```

Use the person's user name in place of `admin`. It prints a one-time password. The person signs in with it, chooses a new password, and sets up two-step sign-in again if their role needs it. The audit log records it.

## Security

- **Sign-in:** passwords and PINs are stored as slow salted hashes. Wrong tries lock the account. Roles that can change important things must use two-step sign-in.
- **Permissions:** every address is refused unless a rule allows it, and the server checks each one. Staff limited to a store cannot see another store.
- **Approvals:** discounts, price changes, returns, voids and cash taken from the drawer need a supervisor's PIN.
- **Records:** the database itself refuses to change or delete sales, payments, closed shifts and stock history. Mistakes are corrected with a new entry.
- **Audit log:** each entry is chained to the one before, so a changed or missing entry shows. Check it in Admin, Audit log.
- **Offline sales:** the server works out every sale again when it arrives. Anything unusual is marked for review: a window lists those sales when someone who may review sales opens the Sales page.
- **Drawer counts:** the cashier counts without being told the expected amount.

What is left to you: full-disk encryption on the server and till computers, Windows updates, copying backups elsewhere, and giving each person their own sign-in.

## For developers

| Folder | What is in it |
|---|---|
| `server` | ASP.NET Core 10, EF Core, SQL Server. The built pages are in `server/wwwroot`. |
| `web` | Next.js, React and TypeScript. `src/app` holds the addresses, `src/till` the till, `src/office` the office. |
| `handheld` | The Android app for the Chainway C72, in Java. |
| `shared` | Price examples that both the server and the till must work out the same way. |
| `tests` | Server tests. The web tests are in `web/tests`. |
| `tools` | The RFID reader simulator, the program that makes the sample items, and the one that moves data from the older version. |
| `sample-items` | 30 items to import, with pictures. |

Money is stored as whole paisa, quantities as thousandths, percentages as hundredths of a percent, and times as UTC.

```powershell
cd web; npm install; npm run build    # rebuild the pages after changing them
cd web; npm run dev                   # pages that change while you edit, on port 5282, with the server running
cd web; npm test                      # web tests
cd tests; dotnet test                 # server tests, about 3 minutes. They make and delete their own databases on .\SQLEXPRESS
cd handheld; node tests/run.mjs       # the parts of the C72 app that need no handheld
```

Stop the server before building it again, because Windows locks a running program.

**Pages:** Next.js builds them as plain files, and the ASP.NET Core server sends them. Nothing but the server has to run in the shop. The build moves the small scripts Next.js writes inside its pages into files, so the server can keep refusing any script that is not a file of its own.

**Database:** SQL Server 2016 or later, at compatibility level 130, so nothing newer is ever asked of it. All changes go through EF Core. The rules that make records permanent are triggers in the migration, so they hold for every program that opens the database. Changes take turns through one lock (`sp_getapplock`), and reading never waits for them. The tests use another server when `SMA_TEST_SQL` holds a connection to it.
