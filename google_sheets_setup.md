# Google Sheets Integration Setup Guide

Follow these steps to connect your local scraper and connection script to your Google Sheet:
`https://docs.google.com/spreadsheets/d/14X0BNjiqUS-ZFAYtnSZAVmX3DjlpljKNGBFHqBce6eA/edit`

---

## Step 1: Add the Apps Script code to your Google Sheet
1. Open your Google Sheet in your web browser.
2. In the top menu, click **Extensions** -> **Apps Script**.
3. Delete any default code in the editor (e.g. `function myFunction() { ... }`).
4. Copy and paste the following code into the editor:

```javascript
function doGet(e) {
  return ContentService.createTextOutput("Google Sheets Web App is active!").setMimeType(ContentService.MimeType.TEXT);
}

// Robust helper to find the LinkedIn Tracker sheet case-insensitively
function getLinkedInSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var name = sheets[i].getName().toLowerCase().replace(/[\s_-]+/g, '');
    if (name.indexOf("linkedin") !== -1) {
      return sheets[i];
    }
  }
  // Fallback to the first sheet
  return sheets[0];
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000); // 30s lock wait for safety
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: "Could not obtain script lock: " + err.message }))
                         .setMimeType(ContentService.MimeType.JSON);
  }
  
  try {
    var sheet = getLinkedInSheet();
    var data = JSON.parse(e.postData.contents);
    
    // 1. Get Unsent Leads
    if (data.action === "getUnsent") {
      var rows = sheet.getDataRange().getValues();
      var unsent = [];
      for (var i = 11; i < rows.length; i++) {
        var name = rows[i][2]; // Column C
        var url = rows[i][8];  // Column I
        var sent = rows[i][9];  // Column J
        var message = rows[i][16] || rows[i][15]; // Column Q
        
        if (url && message && (!sent || sent === "")) {
          unsent.push({
            rowIndex: i,
            fullName: name,
            profileUrl: url,
            message: message
          });
        }
      }
      return ContentService.createTextOutput(JSON.stringify(unsent)).setMimeType(ContentService.MimeType.JSON);
    }

    // 2. Get Pending/Sent Leads (for acceptance checking)
    if (data.action === "getPendingOrSent") {
      var rows = sheet.getDataRange().getValues();
      var pending = [];
      for (var i = 11; i < rows.length; i++) {
        var name = rows[i][2]; // Column C
        var url = rows[i][8];  // Column I
        var sent = rows[i][9];  // Column J
        
        if (url && sent && (sent === "Pending" || sent.toString().toLowerCase().indexOf("sent") !== -1)) {
          pending.push({
            rowIndex: i,
            fullName: name,
            profileUrl: url,
            status: sent
          });
        }
      }
      return ContentService.createTextOutput(JSON.stringify(pending)).setMimeType(ContentService.MimeType.JSON);
    }

    // 3. Get Connected Leads (for follow-ups and reply-checking)
    if (data.action === "getConnectedLeads") {
      var rows = sheet.getDataRange().getValues();
      var connected = [];
      for (var i = 11; i < rows.length; i++) {
        var name = rows[i][2];       // Column C
        var status = rows[i][5];     // Column F
        var url = rows[i][8];        // Column I
        var sent = rows[i][9];       // Column J
        var category = rows[i][15];   // Column P
        var lastTouchpoint = rows[i][12]; // Column M
        var nextAction = rows[i][13]; // Column N
        var followUpDate = rows[i][14]; // Column O
        
        var isConnected = (status && status.toString().toLowerCase().trim() === "connected") ||
                          (sent && sent.toString().toLowerCase().trim() === "connected");
                          
        if (url && isConnected) {
          connected.push({
            rowIndex: i,
            fullName: name,
            profileUrl: url,
            status: status || sent,
            category: category || "CAT-2",
            lastTouchpoint: lastTouchpoint || "",
            nextAction: nextAction || "",
            followUpDate: followUpDate || ""
          });
        }
      }
      return ContentService.createTextOutput(JSON.stringify(connected)).setMimeType(ContentService.MimeType.JSON);
    }
    
    // 4. Update Connection Status / Multi-column updates
    if (data.action === "updateRow") {
      var rowNum = data.rowIndex + 1; // Google Sheets is 1-indexed
      if (data.status !== undefined) {
        sheet.getRange(rowNum, 10).setValue(data.status); // Column J
      }
      if (data.updates && typeof data.updates === "object") {
        for (var colStr in data.updates) {
          var colCol = parseInt(colStr, 10);
          if (!isNaN(colCol)) {
            sheet.getRange(rowNum, colCol).setValue(data.updates[colStr]);
          }
        }
      }
      return ContentService.createTextOutput(JSON.stringify({ success: true })).setMimeType(ContentService.MimeType.JSON);
    }
    
    // 5. Append Scraped Leads with Deduplication
    if (data.action === "appendLeads") {
      var leads = data.leads;
      var rows = sheet.getDataRange().getValues();
      var existingUrls = new Set();
      
      for (var i = 11; i < rows.length; i++) {
        if (rows[i][8]) {
          existingUrls.add(rows[i][8].toString().toLowerCase().trim());
        }
      }
      
      var added = 0;
      var lastRow = sheet.getLastRow();
      if (lastRow < 11) lastRow = 11;
      
      var serialNumber = lastRow - 11 + 1;
      
      for (var k = 0; k < leads.length; k++) {
        var lead = leads[k];
        var cleanUrl = lead.profileUrl.toLowerCase().trim();
        
        if (existingUrls.has(cleanUrl)) continue;
        
        var dateStr = Utilities.formatDate(new Date(), "GMT+5:30", "dd-MMM-yy");
        var followUpDate = new Date();
        followUpDate.setDate(followUpDate.getDate() + 3);
        var followUpStr = Utilities.formatDate(followUpDate, "GMT+5:30", "dd-MMM-yy");
        
        var rowData = [
          null, // Column A (empty)
          serialNumber++, // Column B (#)
          lead.fullName, // Column C (Full Name)
          lead.headline, // Column D (Job Title)
          lead.companyName, // Column E (Company)
          "Contacted", // Column F (Status)
          dateStr, // Column G (Date Added)
          lead.location, // Column H (City)
          lead.profileUrl, // Column I (LinkedIn URL)
          "", // Column J (Connection Sent)
          "Undecided", // Column K (Product Interest)
          "", // Column L (Plan Value)
          "Auto-added via Google Sheet integration", // Column M (Last Touchpoint)
          "Send connection request", // Column N (Next Action)
          followUpStr, // Column O (Follow-up Date)
          lead.category, // Column P (Category)
          lead.draftMessage // Column Q (Notes / Insights)
        ];
        
        sheet.appendRow(rowData);
        added++;
        existingUrls.add(cleanUrl);
      }
      return ContentService.createTextOutput(JSON.stringify({ success: true, addedCount: added }))
                           .setMimeType(ContentService.MimeType.JSON);
    }
    
    return ContentService.createTextOutput(JSON.stringify({ error: "Unknown action" })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: err.message })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}
```

5. Click the **Save** icon (disk symbol) at the top of the editor.

---

## Step 2: Deploy the Script as a Web App
1. At the top right of the Apps Script page, click **Deploy** -> **New deployment**.
2. Click the gear icon next to "Select type" and select **Web app**.
3. Configure the settings:
   - **Description:** `LinkedIn Scraper Integration` (or leave empty)
   - **Execute as:** `Me (your-email@gmail.com)`
   - **Who has access:** `Anyone` (this allows the local node script to fetch/post data safely)
4. Click **Deploy**.
5. Google will ask you to **Authorize Access**. Click **Authorize access**, log in with your Google Account, click **Advanced**, and click **Go to Untitled project (unsafe)** to approve the script permissions.
6. Once deployed, copy the **Web app URL** (it ends with `/exec`).

---

## Step 3: Add the URL to your local `.env` file
1. Open the `.env` file inside your `leads_scraper` project folder.
2. Update the `GOOGLE_SHEET_URL` variable with your deployed URL:
   ```env
   GOOGLE_SHEET_URL="https://script.google.com/macros/s/xxxx/exec"
   ```
3. Save the `.env` file.

---

## Step 4: Run your scripts!
Now when you run the scraper or the outreach script, they will automatically read and write directly to your Google Sheet!

* **Run Scraper & Appender:**
  ```powershell
  node run_local.js
  ```
* **Run Outreach Connection Automator:**
  ```powershell
  node send_connections.js
  ```

*(If you ever remove or comment out `GOOGLE_SHEET_URL` in `.env`, the scripts will automatically fall back to using your local `LinkedIn_Tracker.xlsx` file on your desktop.)*
