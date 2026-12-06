MAA KRUPA CREATION - GST BILLING SOFTWARE
=========================================

HOW TO START (Windows)
1. Install Node.js (LTS, version 22 or newer) from https://nodejs.org  - one time only.
2. Unzip this folder anywhere (for example D:\MaaKrupaBilling).
3. Double-click  start.bat   - the browser opens by itself.
   Keep the black window open while you work. Close it to stop the software.
Mac / Linux: run  ./start.sh

FIRST LOGIN
   Username: admin      Password: admin123
   Go to Settings > My Password and change it immediately.

FIRST-TIME SETUP (10 minutes)
1. Settings > Company        : address, phone, email (printed on invoices)
2. Settings > Bank           : bank details (printed on invoices)
3. Settings > Logo & Signature : upload logo and signature image
4. Settings > Numbering & GST : prefixes, GST rate list, units
5. Add Customers (opening balance = old amount they already owe you)
6. Add Products (optional - you can also type goods directly on invoices)

DAILY USE
 - Mill Challans  : create challan, enter/paste taka and meters, print PDF.
                    "Convert to Invoice" makes an invoice from the challan.
 - Invoices       : + New Invoice. GST (CGST+SGST or IGST) is automatic from the customer's state.
                    Use "Export under LUT" for zero-tax export invoices.
 - Payment Receipts: + New Receipt. Auto-allocate pays oldest invoices first; part payments are fine.
 - Outstanding / Statements: see who owes what; send statement on WhatsApp.
 - Reports        : 14 reports with PDF / Excel / CSV export.

USE FROM MOBILE / OTHER COMPUTERS
 The black window shows an address like http://192.168.1.5:3000 . Open it on any phone
 or computer connected to the same Wi-Fi. Run the software on one computer only.

YOUR DATA AND BACKUP
 - All data is in the folder  data\billing.db
 - A backup is made automatically every day into the  backups  folder.
 - Settings > Backup lets you download a copy - keep one on a pen drive or email it to yourself weekly.
 - To restore: close the software, copy a backup file to data\ and rename it billing.db.

IMPORTANT NOTES
 - Invoices cannot be deleted - only cancelled (with a reason). Cancelled invoices are excluded from sales
   and outstanding but remain in the audit log.
 - Old invoices never change when you change product rates or GST settings.
 - GSTIN is validated (format + check digit) and state/PAN are filled from it. Fetching the company name
   from the GST portal needs an official paid GST API, so it is not included.
 - WhatsApp / Email buttons download the PDF and open WhatsApp / your mail app with the message ready;
   you attach the downloaded PDF and press send.
 - Invoice and challan layouts are standard Indian formats. Colours, titles, terms, copies, taka columns
   can be changed in Settings > Invoice / Challan Design.
 - The software is for use inside your office network. Do not expose it directly to the internet.
