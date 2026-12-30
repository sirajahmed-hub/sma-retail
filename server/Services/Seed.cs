using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Domain;
using SmaRetail.Security;

namespace SmaRetail.Services;

public static class Seed
{
    public static List<Role> BuiltInRoles(bool ownerNeedsTwoFactor)
    {
        static Role R(string name, bool twoFactor, params string[] perms) => new() { Name = name, BuiltIn = true, RequireTwoFactor = twoFactor, Permissions = string.Join(',', perms) };
        return
        [
            R("Admin", ownerNeedsTwoFactor, [.. Perm.All.Select(p => p.Key)]),
            R("Manager", false, Perm.Sell, Perm.Discount, Perm.Price, Perm.Return, Perm.Void, Perm.Oversell, Perm.Drawer, Perm.Products, Perm.Stock, Perm.Purchasing, Perm.Customers, Perm.Rfid, Perm.Money, Perm.Reports, Perm.Cost, Perm.Review),
            R("Supervisor", false, Perm.Sell, Perm.Discount, Perm.Price, Perm.Return, Perm.Void, Perm.Oversell, Perm.Drawer, Perm.Customers, Perm.Reports),
            R("Cashier", false, Perm.Sell),
            R("Stock keeper", false, Perm.Stock, Perm.Purchasing, Perm.Rfid),
        ];
    }

    /// <summary>A made-up shop to try things in. Passwords are random and written only to a file in the data folder.</summary>
    /// <summary>When the set-up codes of a demo stop working: never, in practice. A code still works only once, and the ones made in Admin keep their 15 minutes.</summary>
    public static readonly DateTime NoLimit = new(2999, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    public static async Task<string> Demo(IServiceProvider sp, string dataDir)
    {
        var db = sp.GetRequiredService<Db>();
        var stock = sp.GetRequiredService<StockService>();
        var sales = sp.GetRequiredService<SalesService>();
        var settings = sp.GetRequiredService<SettingsStore>();
        var now = DateTime.UtcNow;
        var rnd = new Random(42); // the same shop every time; only the passwords differ
        await using var tx = await db.BeginWrite();

        await settings.Set("business.name", "Demo Mart");
        await settings.Set("demo", "on");
        var lhr = new Store { Code = "LHR", Name = "Lahore, Main Boulevard", Address = "12 Main Boulevard, Lahore", Phone = "042 0000000", TaxNumber = "DEMO-0001", TimeZone = "Asia/Karachi", ReceiptFooter = "Thank you for shopping with us. Keep this receipt for returns within 14 days." };
        var isb = new Store { Code = "ISB", Name = "Islamabad, Blue Area", Address = "5 Blue Area, Islamabad", Phone = "051 0000000", TaxNumber = "DEMO-0002", TimeZone = "Asia/Karachi", ReceiptFooter = lhr.ReceiptFooter };
        db.Stores.AddRange(lhr, isb);
        var gst = new TaxRate { Name = "Sales tax", RateBp = 1800 };
        var none = new TaxRate { Name = "No tax", RateBp = 0 };
        db.TaxRates.AddRange(gst, none);
        var bank = new MoneyAccount { Name = "Demo Bank, current account", Kind = "bank" };
        var boxL = new MoneyAccount { Name = "Cash box, Lahore", Kind = "cash", StoreId = lhr.Id };
        var boxI = new MoneyAccount { Name = "Cash box, Islamabad", Kind = "cash", StoreId = isb.Id };
        db.MoneyAccounts.AddRange(bank, boxL, boxI);

        // ---------- people ----------
        var roles = BuiltInRoles(ownerNeedsTwoFactor: false);
        db.Roles.AddRange(roles);
        var logins = new StringBuilder("SMA Retail V2 demo sign-ins. Made-up shop, random passwords. Delete this file when you are done.\r\n\r\n");
        logins.AppendLine($"{"User name",-14}{"Password",-22}{"Staff no.",-12}{"PIN",-10}{"Role",-14}Store");
        User Person(string userName, string fullName, string code, int role, Store? store)
        {
            var password = string.Join('-', Enumerable.Range(0, 4).Select(_ => Secrets.NewCode(4).ToLowerInvariant()));
            string pin;
            while (true) { pin = RandomNumberGenerator.GetInt32(1_000_000).ToString("000000"); try { Secrets.CheckPin(pin); break; } catch (Refuse) { } }
            var u = new User { UserName = userName, FullName = fullName, StaffCode = code, RoleId = roles[role].Id, Role = roles[role], StoreId = store?.Id, PasswordHash = Secrets.Hash(password), PinHash = Secrets.Hash(pin) };
            db.Users.Add(u);
            logins.AppendLine($"{userName,-14}{(role == 3 ? "(till only)" : password),-22}{code,-12}{(role == 4 ? "(no till)" : pin),-10}{roles[role].Name,-14}{store?.Name ?? "All stores"}");
            return u;
        }
        var owner = Person("admin", "Sana Malik", "100", 0, null);
        var manager = Person("manager", "Bilal Ahmed", "101", 1, lhr);
        Person("supervisor", "Hina Raza", "102", 2, lhr);
        var c1 = Person("cashier1", "Usman Tariq", "103", 3, lhr);
        var c2 = Person("cashier2", "Ayesha Noor", "104", 3, lhr);
        var c3 = Person("cashier3", "Imran Shah", "105", 3, isb);
        Person("stock", "Farah Iqbal", "106", 4, lhr);

        // ---------- products ----------
        Category Cat(string name, string colour) { var c = new Category { Name = name, Colour = colour }; db.Categories.Add(c); return c; }
        var grocery = Cat("Grocery", "#2f9e6e"); var drinks = Cat("Drinks", "#2b8fb8"); var snacks = Cat("Snacks", "#d9822b"); var dairy = Cat("Dairy", "#5a7fd6");
        var care = Cat("Personal care", "#b0569b"); var home = Cat("Household", "#7a6ff0"); var clothes = Cat("Clothing", "#c24d4d"); var gifts = Cat("Gift packs", "#b08b2e");
        Supplier Sup(string code, string name, string contact) { var s = new Supplier { Code = code, Name = name, Company = name, Contact = contact, FirstName = contact, Phone = "0300 0000000", City = "Lahore", Country = "Pakistan", ClientType = "Wholesaler" }; db.Suppliers.Add(s); return s; }
        var s1 = Sup("S001", "Punjab Foods Trading", "Kashif"); var s2 = Sup("S002", "City Beverages", "Nadia"); var s3 = Sup("S003", "Textile House", "Waqas"); var s4 = Sup("S004", "HomeCare Distributors", "Saima");

        var barcode = 890100000000L;
        var all = new List<Variant>();
        var tagged = new HashSet<Guid>(); // clothes come with the maker's RFID tags; everything else gets its EPCs from us
        var opened = now.AddDays(-30);
        Product Add(string name, Category c, Supplier? s, TaxRate t, (string Label, string Sku, long Rs, long CostRs)[] items, string unit = "pc", bool weight = false, bool expiry = false, bool tags = false, string kind = "standard", long reorder = 12)
        {
            var p = new Product { Name = name, CategoryId = c.Id, SupplierId = s?.Id, TaxRateId = t.Id, Unit = unit, SoldByWeight = weight, TrackExpiry = expiry, TrackRfid = kind == "standard" && !weight, Kind = kind };
            if (tags) tagged.Add(p.Id);
            if (s is not null) db.ItemSuppliers.Add(new ItemSupplier { ProductId = p.Id, SupplierId = s.Id, Rank = 1, Code = $"{s.Code}-{items[0].Sku}", Cost = items[0].CostRs * 100 });
            foreach (var (label, sku, rs, cost) in items)
            {
                var v = new Variant { ProductId = p.Id, Product = p, Label = label, Sku = sku, Barcode = Ean13(++barcode), Price = rs * 100, Cost = cost * 100, ReorderPoint = kind == "bundle" ? 0 : reorder * 1000, ReorderQty = kind == "bundle" ? 0 : reorder * 3000 };
                p.Variants.Add(v); all.Add(v);
                db.PriceChanges.Add(new PriceChange { VariantId = v.Id, Price = v.Price, At = opened, UserId = owner.Id });
            }
            db.Products.Add(p);
            return p;
        }
        Add("Basmati rice", grocery, s1, none, [("1 kg", "RICE-1", 380, 310), ("5 kg", "RICE-5", 1850, 1520)]);
        Add("Wheat flour", grocery, s1, none, [("5 kg", "FLR-5", 720, 610), ("10 kg", "FLR-10", 1390, 1190)]);
        Add("Cooking oil", grocery, s1, gst, [("1 litre", "OIL-1", 560, 470), ("5 litre", "OIL-5", 2750, 2320)]);
        Add("White sugar", grocery, s1, none, [("", "SUG-1", 165, 142)], "kg", weight: true, reorder: 40);
        Add("Red lentils", grocery, s1, none, [("", "LEN-1", 320, 262)], "kg", weight: true, reorder: 25);
        var tea = Add("Black tea", grocery, s1, gst, [("190 g", "TEA-190", 420, 335), ("430 g", "TEA-430", 910, 735)]);
        Add("Iodised salt", grocery, s1, none, [("800 g", "SALT-8", 60, 42)]);
        Add("Mineral water", drinks, s2, gst, [("500 ml", "WTR-05", 60, 38), ("1.5 litre", "WTR-15", 110, 74)], reorder: 36);
        Add("Cola", drinks, s2, gst, [("500 ml", "COL-05", 120, 88), ("1.5 litre", "COL-15", 220, 168)], reorder: 24);
        Add("Orange juice", drinks, s2, gst, [("1 litre", "JUI-1", 340, 262)], expiry: true);
        Add("Potato crisps", snacks, s2, gst, [("Salted", "CRS-SAL", 100, 72), ("Masala", "CRS-MAS", 100, 72)], reorder: 30);
        var biscuits = Add("Biscuits", snacks, s2, gst, [("Family pack", "BIS-FAM", 180, 136)], reorder: 24);
        Add("Dark chocolate", snacks, s2, gst, [("80 g", "CHO-80", 350, 268)]);
        Add("Roasted almonds", snacks, s1, gst, [("", "ALM-1", 3200, 2600)], "kg", weight: true, reorder: 4);
        Add("Fresh milk", dairy, s1, none, [("1 litre", "MLK-1", 290, 248)], expiry: true, reorder: 20);
        Add("Yogurt", dairy, s1, none, [("1 kg", "YOG-1", 340, 282)], expiry: true);
        Add("Cheddar cheese", dairy, s1, gst, [("200 g", "CHS-2", 690, 560)], expiry: true, reorder: 6);
        var soap = Add("Bath soap", care, s4, gst, [("Rose", "SOA-ROS", 150, 108), ("Lemon", "SOA-LEM", 150, 108)], reorder: 20);
        Add("Shampoo", care, s4, gst, [("185 ml", "SHA-185", 450, 342), ("360 ml", "SHA-360", 820, 640)]);
        Add("Toothpaste", care, s4, gst, [("100 g", "TTH-100", 290, 212)]);
        Add("Washing powder", home, s4, gst, [("1 kg", "WSH-1", 540, 430), ("3 kg", "WSH-3", 1540, 1250)]);
        Add("Dishwashing liquid", home, s4, gst, [("500 ml", "DSH-5", 330, 246)]);
        Add("Kitchen roll", home, s4, gst, [("2 rolls", "KIT-2", 260, 188)]);
        Add("Cotton T-shirt", clothes, s3, gst, [("White, S", "TSH-WH-S", 1450, 820), ("White, M", "TSH-WH-M", 1450, 820), ("White, L", "TSH-WH-L", 1450, 820), ("Black, M", "TSH-BK-M", 1450, 820), ("Black, L", "TSH-BK-L", 1450, 820)], tags: true, reorder: 5);
        Add("Denim jeans", clothes, s3, gst, [("Blue, 32", "JNS-BL-32", 3950, 2350), ("Blue, 34", "JNS-BL-34", 3950, 2350), ("Black, 32", "JNS-BK-32", 4150, 2480)], tags: true, reorder: 4);
        Add("Lawn kurta", clothes, s3, gst, [("Green, M", "KRT-GR-M", 2850, 1640), ("Green, L", "KRT-GR-L", 2850, 1640)], tags: true, reorder: 4);
        // Wholesale prices, for customers on Level 2 and for anyone who buys enough at once.
        foreach (var (sku, rs, least) in new[] { ("RICE-1", 360L, 10L), ("RICE-5", 1780L, 5L), ("FLR-10", 1340L, 5L), ("OIL-5", 2640L, 4L), ("WTR-15", 100L, 24L), ("COL-15", 205L, 24L), ("WSH-3", 1480L, 6L) })
        {
            var v = all.First(v => v.Sku == sku);
            v.Price2 = rs * 100; v.Break2 = least * 1000;
            db.PriceChanges.Add(new PriceChange { VariantId = v.Id, Level = 2, Price = v.Price2, At = opened, UserId = owner.Id });
        }
        // What the cashier is reminded of, and what goes with what.
        tea.Variants[0].TagAlongId = biscuits.Variants[0].Id;
        all.First(v => v.Sku == "COL-05").SubstituteId = all.First(v => v.Sku == "JUI-1").Id;
        all.First(v => v.Sku == "MLK-1").Product!.ReceiptMessage = "Keep in the fridge";
        foreach (var v in all.Where(v => tagged.Contains(v.ProductId))) { v.CommissionType = "price"; v.Commission = 200; v.BaseStock = 20000; v.Product!.SubCategory = "Summer"; }
        var gift = Add("Tea time gift pack", gifts, null, gst, [("", "GIFT-TEA", 690, 0)], kind: "bundle");
        foreach (var (p, i) in new[] { (tea, 0), (biscuits, 0), (soap, 0) })
            db.BundleItems.Add(new BundleItem { BundleVariantId = gift.Variants[0].Id, ComponentVariantId = p.Variants[i].Id, Qty = 1000 });

        var today = lhr.DateAt(now);
        db.Promotions.AddRange(
            new Promotion { Name = "Soap: buy 2, get 1 free", Kind = "bxgy", Scope = "category", ScopeId = care.Id, BuyQty = 2, GetQty = 1, Active = false },
            new Promotion { Name = "Clothing 10% off", Kind = "percent", Scope = "category", ScopeId = clothes.Id, PercentBp = 1000, FromDate = today.AddDays(-5), ToDate = today.AddDays(20) },
            new Promotion { Name = "Crisps: buy 3, get 1 free", Kind = "bxgy", Scope = "category", ScopeId = snacks.Id, BuyQty = 3, GetQty = 1, FromDate = today.AddDays(-10), ToDate = today.AddDays(30) },
            new Promotion { Name = "Rs 200 off with WELCOME200", Kind = "spend", Amount = 20000, MinSpend = 300000, Coupon = "WELCOME200" });

        var customers = new[] { ("Zainab Qureshi", "0300 1110001", 20000L), ("Hamza Butt", "0300 1110002", 0L), ("Maryam Siddiqui", "0300 1110003", 50000L), ("Corner Café", "0300 1110004", 100000L), ("Ali Haider", "0300 1110005", 0L), ("Nimra Javed", "0300 1110006", 10000L) }
            .Select((c, i) => new Customer { Number = 1001 + i, AccountNo = $"{1001 + i}", Name = c.Item1, FirstName = i == 3 ? "" : c.Item1.Split(' ')[0], LastName = i == 3 ? "" : c.Item1.Split(' ')[1], Company = i == 3 ? c.Item1 : "", Phone = c.Item2, City = "Lahore", Country = "Pakistan", ClientType = i == 3 ? "Wholesale" : "Retail", PriceLevel = i == 3 ? 2 : 1, CreditLimit = c.Item3 * 100 }).ToList();
        db.Customers.AddRange(customers);

        // ---------- opening stock and tags ----------
        var singles = all.Where(v => v.Product!.Kind != "bundle").ToList();
        var tags = new Dictionary<(Guid, Guid), Queue<string>>();
        var epcNo = 0;
        foreach (var st in (Store[])[lhr, isb])
            foreach (var v in singles)
            {
                var p = v.Product!;
                // Enough for a month of trade, with a few items left running low on purpose.
                var low = rnd.Next(9) == 0;
                var pieces = tagged.Contains(p.Id) ? rnd.Next(16, 26) : low ? rnd.Next(215, 235) : rnd.Next(330, 560);
                await stock.Move(st.Id, v.Id, pieces * 1000L, "opening", null, owner.Id, "Opening stock", v.Cost, opened,
                    p.TrackExpiry ? $"B{rnd.Next(1000, 9999)}" : null, p.TrackExpiry ? today.AddDays(rnd.Next(5, 120)) : null);
                if (!tagged.Contains(p.Id)) continue;
                var q = tags[(st.Id, v.Id)] = new();
                for (var i = 0; i < pieces; i++)
                {
                    var epc = $"3034F{++epcNo:X19}";
                    db.RfidTags.Add(new RfidTag { Epc = epc, VariantId = v.Id, StoreId = st.Id, CreatedAt = opened });
                    q.Enqueue(epc);
                }
            }

        // ---------- tills ----------
        var tills = new List<Till>();
        foreach (var (st, n) in new[] { (lhr, 1), (lhr, 2), (isb, 1) }) { var t = new Till { StoreId = st.Id, Number = n, Name = $"{st.Code} till {n}" }; tills.Add(t); db.Tills.Add(t); }
        logins.AppendLine("\r\nTill set-up codes (open /till in a browser and type one; each works once, with no time limit)");
        foreach (var t in tills)
        {
            var code = Secrets.NewCode(8);
            t.EnrolCodeHash = Secrets.HashToken(code); t.EnrolCodeExpires = NoLimit;
            logins.AppendLine($"{t.Name,-14}{code[..4]}-{code[4..]}");
        }
        await db.SaveChangesAsync();

        // ---------- four weeks of trade, through the same code the real tills use ----------
        var promos = (await db.Promotions.AsNoTracking().Where(p => p.Active).ToListAsync()).Select(SalesService.ToPromo).ToList();
        var popular = all.SelectMany(v => Enumerable.Repeat(v, tagged.Contains(v.ProductId) ? 1 : v.Price > 100000 ? 2 : 6)).ToList();
        var seqs = tills.ToDictionary(t => t.Id, _ => 0L);
        for (var day = 27; day >= 0; day--)
        {
            var date = today.AddDays(-day);
            foreach (var (tillNo, cashier) in new[] { (0, c1), (1, c2), (2, c3) })
            {
                var till = await db.Tills.FirstAsync(t => t.Id == tills[tillNo].Id);
                var st = till.StoreId == lhr.Id ? lhr : isb;
                DateTime At(double hour) => TimeZoneInfo.ConvertTimeToUtc(date.ToDateTime(TimeOnly.FromTimeSpan(TimeSpan.FromHours(hour)), DateTimeKind.Unspecified), StoreClock.Zone(st.TimeZone));
                if (At(9) > now) continue;
                var shiftId = Guid.CreateVersion7();
                await sales.OpenShift(new(shiftId, cashier.Id, At(9), 500000), till);
                var busy = date.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday ? 15 : 9;
                var hours = Enumerable.Range(0, rnd.Next(busy - 2, busy + 4)).Select(_ => 9.2 + 12.3 * Math.Pow(rnd.NextDouble(), 0.8)).Order().ToList();
                foreach (var hour in hours)
                {
                    var at = At(hour);
                    if (at > now) break;
                    var cart = new List<(Variant V, long Qty, string[] Epcs)>();
                    foreach (var v in Enumerable.Range(0, rnd.Next(1, 7)).Select(_ => popular[rnd.Next(popular.Count)]).Distinct())
                    {
                        if (tagged.Contains(v.ProductId))
                        {
                            if (tags[(st.Id, v.Id)].Count > 3) cart.Add((v, 1000, [tags[(st.Id, v.Id)].Dequeue()]));
                        }
                        else cart.Add((v, v.Product!.SoldByWeight ? rnd.Next(5, v.Price > 100000 ? 12 : 50) * 50L : rnd.Next(1, 4) * 1000L, []));
                    }
                    if (cart.Count == 0) continue;
                    // One cashier gives an unapproved discount now and then, so there is something to review.
                    var slip = day < 6 && tillNo == 1 && rnd.Next(14) == 0;
                    var customer = rnd.Next(4) == 0 ? customers[rnd.Next(customers.Count)] : null;
                    var priced = Pricing.Price(new([.. cart.Select(c => new PriceLine(c.V.Id, c.V.Product!.CategoryId, c.Qty, c.V.Price, c.V.Product.TaxRateId == gst.Id ? 1800 : 0))], promos, st.Id, date, true, null, slip ? 1500 : 0));
                    var pick = rnd.Next(100);
                    var method = customer?.CreditLimit > 0 && pick < 45 && customer.Balance + priced.Total < customer.CreditLimit ? "account" : pick < 62 ? "cash" : pick < 88 ? "card" : "wallet";
                    var rounding = method == "cash" ? Pricing.CashRounding(priced.Total, st.CashRounding) : 0;
                    await sales.Accept(new SaleIn(Guid.CreateVersion7(), shiftId, SalesService.ReceiptNo(st, till, ++seqs[till.Id]), at, cashier.Id, customer?.Id, null, slip ? 1500 : 0, 0,
                        priced.Gross, priced.Discount, priced.Tax, priced.Total, rounding, rnd.Next(12) == 0,
                        [.. cart.Zip(priced.Lines, (c, p) => new SaleLineIn(Guid.CreateVersion7(), c.V.Id, c.Qty, c.V.Price, 0, 0, p.Discount, p.DiscountName, c.V.Product!.TaxRateId == gst.Id ? 1800 : 0, p.Tax, p.Total, null, c.Epcs))],
                        [new PaymentIn(method, priced.Total + rounding, null)], null), till);
                }
                if (day > 0)
                {
                    var shift = await db.Shifts.FirstAsync(s => s.Id == shiftId);
                    var off = rnd.Next(6) == 0 ? rnd.Next(-30, 12) * 1000L : 0;
                    await sales.CloseShift(new(shiftId, cashier.Id, At(21.8), Math.Max(0, await sales.ExpectedCash(shift) + off), off == 0 ? null : "Counted twice"), till);
                }
                else await sales.CloseShift(new(shiftId, cashier.Id, now, await sales.ExpectedCash(await db.Shifts.FirstAsync(s => s.Id == shiftId)), null), till);
            }
        }
        await db.SaveChangesAsync();
        var rfid = sp.GetRequiredService<RfidService>();
        foreach (var st in (Store[])[lhr, isb]) foreach (var v in singles) await rfid.Settle(st.Id, v.Id);

        // ---------- purchasing and money ----------
        var poLines = singles.Where(v => v.Product!.SupplierId == s2.Id).Take(5).Select(v => new PurchaseOrderLine { VariantId = v.Id, Qty = 72000, UnitCost = v.Cost }).ToList();
        db.PurchaseOrders.Add(new PurchaseOrder { Number = 1001, StoreId = lhr.Id, SupplierId = s2.Id, Status = "ordered", CreatedAt = now.AddDays(-2), CreatedBy = manager.Id, Expected = today.AddDays(2), Lines = poLines });
        foreach (var (s, rs, ago) in new[] { (s1, 86500L, 20), (s3, 124000L, 12), (s4, 41200L, 6) })
            db.SupplierEntries.Add(new SupplierEntry { SupplierId = s.Id, StoreId = lhr.Id, Kind = "bill", Reference = $"INV-{rnd.Next(1000, 9999)}", Amount = rs * 100, Date = today.AddDays(-ago), Due = today.AddDays(30 - ago), At = now.AddDays(-ago), UserId = manager.Id });
        foreach (var (what, rs, ago, st, acc) in new[] { ("Rent", 45000L, 25, lhr, bank), ("Electricity", 18200L, 14, lhr, bank), ("Electricity", 11900L, 13, isb, bank), ("Cleaning", 2500L, 9, lhr, boxL), ("Internet", 4500L, 8, lhr, bank), ("Repairs", 3200L, 4, isb, boxI), ("Packing bags", 5600L, 2, lhr, boxL) })
            db.MoneyEntries.Add(new MoneyEntry { AccountId = acc.Id, StoreId = st.Id, Kind = "expense", Category = what, Amount = -rs * 100, Date = today.AddDays(-ago), At = now.AddDays(-ago), UserId = manager.Id });
        await db.SaveChangesAsync();
        await sp.GetRequiredService<Audit>().Write("demo", "Demo Mart", "Demo shop created", null, owner);
        await tx.CommitAsync();
        db.Announce();

        var file = Path.Combine(dataDir, "demo-logins.txt");
        await File.WriteAllTextAsync(file, logins.ToString());
        return file;
    }

    public static string Ean13(long twelve)
    {
        var s = twelve.ToString("000000000000");
        var sum = s.Select((c, i) => (c - '0') * (i % 2 == 0 ? 1 : 3)).Sum();
        return s + (10 - sum % 10) % 10;
    }
}
