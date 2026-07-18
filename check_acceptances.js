require('dotenv').config();
const { chromium } = require('playwright');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

// Path to Excel Tracker on Desktop
const EXCEL_PATH = path.resolve(
  process.env.USERPROFILE || process.env.HOME,
  'OneDrive/Desktop/LinkedIn_Tracker.xlsx'
);
const EXCEL_PATH_ALT = path.resolve(
  process.env.USERPROFILE || process.env.HOME,
  'Desktop/LinkedIn_Tracker.xlsx'
);

// Random delay helper
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms + Math.random() * 2000));

/**
 * Helper to get local excel path
 */
function getExcelPath() {
  const EXCEL_PATH = path.resolve(process.env.USERPROFILE || process.env.HOME, 'OneDrive/Desktop/LinkedIn_Tracker.xlsx');
  const EXCEL_PATH_ALT = path.resolve(process.env.USERPROFILE || process.env.HOME, 'Desktop/LinkedIn_Tracker.xlsx');
  return (!fs.existsSync(EXCEL_PATH) && fs.existsSync(EXCEL_PATH_ALT)) ? EXCEL_PATH_ALT : EXCEL_PATH;
}

/**
 * Fetches pending/sent leads from Google Sheet or local Excel fallback.
 */
async function getPendingLeads(workbook, worksheet) {
  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  if (googleSheetUrl && googleSheetUrl.trim() !== '') {
    console.log(`[ACCEPTANCE] GOOGLE_SHEET_URL detected. Fetching pending leads from Google Sheet...`);
    try {
      const response = await fetch(googleSheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'getPendingOrSent' })
      });
      if (!response.ok) {
        throw new Error(`Web app returned status ${response.status}`);
      }
      const data = await response.json();
      if (data.error) {
        throw new Error(data.error);
      }
      return data;
    } catch (err) {
      console.error(`[WARN] Failed to fetch from Google Sheets: ${err.message}. Falling back to local Excel...`);
    }
  }

  // Local Excel Fallback - Load dynamically if not passed
  let targetWorksheet = worksheet;
  if (!targetWorksheet) {
    const targetPath = getExcelPath();
    if (fs.existsSync(targetPath)) {
      const wb = XLSX.readFile(targetPath);
      let name = wb.SheetNames.find(n => n.toLowerCase().includes('linkedin'));
      if (!name) name = wb.SheetNames[0];
      targetWorksheet = wb.Sheets[name];
    }
  }

  if (!targetWorksheet) {
    console.error(`[ACCEPTANCE] [ERROR] Could not load Excel tracker fallback.`);
    return [];
  }

  const range = XLSX.utils.decode_range(targetWorksheet['!ref'] || 'B11:Q11');
  const pendingLeads = [];
  for (let r = 11; r <= range.e.r; r++) {
    const nameCell = targetWorksheet['C' + (r + 1)]?.v;
    const urlCell = targetWorksheet['I' + (r + 1)]?.v;
    const sentCell = targetWorksheet['J' + (r + 1)]?.v;

    // We check rows that are pending or sent
    if (urlCell && sentCell && (sentCell === 'Pending' || sentCell.toLowerCase().includes('sent'))) {
      pendingLeads.push({
        rowIndex: r,
        fullName: nameCell || 'Unknown Name',
        profileUrl: urlCell,
        status: sentCell
      });
    }
  }
  return pendingLeads;
}

/**
 * Updates status to Connected in Google Sheet or local Excel.
 */
async function markAsConnected(lead, workbook, worksheet, targetPath) {
  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  if (googleSheetUrl && googleSheetUrl.trim() !== '') {
    try {
      const response = await fetch(googleSheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateRow',
          rowIndex: lead.rowIndex,
          status: 'Connected',
          updates: { 6: 'Connected' }
        })
      });
      if (!response.ok) {
        throw new Error(`Web app returned status ${response.status}`);
      }
      const data = await response.json();
      if (data.error) {
        throw new Error(data.error);
      }
      console.log(`[GOOGLE SHEETS] Updated status for ${lead.fullName} to: Connected`);
      return;
    } catch (err) {
      console.error(`[WARN] Google Sheets update failed: ${err.message}. Saving to local Excel fallback...`);
    }
  }

  // Local Excel Fallback - Load dynamically if not passed
  let targetWb = workbook;
  let targetWs = worksheet;
  let tPath = targetPath || getExcelPath();

  if (!targetWb || !targetWs) {
    try {
      targetWb = XLSX.readFile(tPath);
      let name = targetWb.SheetNames.find(n => n.toLowerCase().includes('linkedin'));
      if (!name) name = targetWb.SheetNames[0];
      targetWs = targetWb.Sheets[name];
    } catch (err) {
      console.error(`[ERROR] Failed to load Excel workbook on fallback: ${err.message}`);
      return;
    }
  }

  // Update Status column (F) and Connection Sent column (J)
  targetWs['J' + (lead.rowIndex + 1)] = { t: 's', v: 'Connected' };
  targetWs['F' + (lead.rowIndex + 1)] = { t: 's', v: 'Connected' };

  try {
    XLSX.writeFile(targetWb, tPath);
    console.log(`[EXCEL] Marked ${lead.fullName} as Connected in local Excel.`);
  } catch (excelErr) {
    if (excelErr.code === 'EBUSY' || excelErr.message.includes('busy or locked')) {
      console.error(`\n[CRITICAL EXCEL ERROR]: Could not update Excel because it is open!`);
      console.error(`👉 PLEASE CLOSE 'LinkedIn_Tracker.xlsx' in Microsoft Excel and run again.\n`);
    }
    throw excelErr;
  }
}

// Helper to extract a search keyword for the name
function getSearchName(fullName) {
  const words = fullName.split(/\s+/).map(w => w.replace(/[^a-zA-Z0-9]/g, '')).filter(w => w.length > 0);
  const prefixes = ['dr', 'mr', 'ms', 'mrs', 'prof', 'er'];
  if (words.length > 1 && prefixes.includes(words[0].toLowerCase())) {
    return words[1];
  }
  return words[0] || '';
}

async function main() {
  let targetPath = EXCEL_PATH;
  if (!fs.existsSync(targetPath) && fs.existsSync(EXCEL_PATH_ALT)) {
    targetPath = EXCEL_PATH_ALT;
  }

  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  let workbook = null;
  let worksheet = null;

  if (!googleSheetUrl || googleSheetUrl.trim() === '') {
    if (!fs.existsSync(targetPath)) {
      console.error(`[ACCEPTANCE] Excel tracker not found at: ${targetPath}`);
      return;
    }
    console.log(`[ACCEPTANCE] Loading Excel tracker: ${targetPath}`);
    workbook = XLSX.readFile(targetPath);
    let name = workbook.SheetNames.find(n => n.toLowerCase().includes('linkedin'));
    if (!name) name = workbook.SheetNames[0];
    worksheet = workbook.Sheets[name];
  }

  const pendingLeads = await getPendingLeads(workbook, worksheet);
  console.log(`[ACCEPTANCE] Found ${pendingLeads.length} pending/sent invitations to check.`);

  if (pendingLeads.length === 0) {
    console.log('[ACCEPTANCE] No pending invitations to check. Exiting.');
    return;
  }

  const sessionPath = path.resolve(process.env.SESSION_PATH || './.session');
  console.log(`[ACCEPTANCE] Launching headed browser using session context...`);

  // Launch browser with the saved LinkedIn session context
  const context = await chromium.launchPersistentContext(sessionPath, {
    headless: false, // Run in headed mode so user can see it checking
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--disable-blink-features=AutomationControlled'
    ],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 }
  });

  const page = await context.newPage();

  for (const lead of pendingLeads) {
    console.log(`\n----------------------------------------`);
    console.log(`[ACCEPTANCE] Checking status for: ${lead.fullName}`);
    console.log(`[ACCEPTANCE] Profile: ${lead.profileUrl}`);

    try {
      await page.goto(lead.profileUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(4000); // Wait for page to load fully

      // Check distance degree badge or "Message" buttons
      const searchName = getSearchName(lead.fullName);
      let nameHeading = page.locator('h2, h1').filter({ hasText: searchName }).first();
      let topCard = nameHeading.locator('xpath=./ancestor::section').first();
      let topCardExists = await topCard.count() > 0;

      if (!topCardExists) {
        topCard = page.locator('main section').first();
        topCardExists = await topCard.count() > 0;
      }

      if (!topCardExists) {
        console.log(`[ACCEPTANCE] [WARN] Could not locate profile top card. Checking text content fallback.`);
      }

      let isConnected = false;

      // Method 1: Check for 1st-degree badge next to name or in top card
      const distBadge = page.locator('.dist-value, span.dist-value').first();
      if (await distBadge.count() > 0) {
        const badgeText = (await distBadge.innerText() || '').trim();
        console.log(`[ACCEPTANCE] Detected distance badge: "${badgeText}"`);
        if (badgeText.includes('1st')) {
          isConnected = true;
        }
      }

      // Method 2: Check for a primary "Message" button in the top card
      if (!isConnected && topCardExists) {
        const topCardButtons = topCard.locator('button');
        const buttonCount = await topCardButtons.count();
        for (let i = 0; i < buttonCount; i++) {
          const btn = topCardButtons.nth(i);
          const text = (await btn.innerText() || '').trim().toLowerCase();
          const isVisible = await btn.isVisible();
          if (isVisible && text === 'message') {
            isConnected = true;
            console.log(`[ACCEPTANCE] Message button visible. Assuming Connected.`);
            break;
          }
        }
      }

      // Method 3: Check overall page content text as absolute fallback
      if (!isConnected) {
        const pageContent = await page.textContent('body');
        if (pageContent.includes('1st degree connection')) {
          isConnected = true;
          console.log(`[ACCEPTANCE] Found "1st degree connection" text on page.`);
        }
      }

      if (isConnected) {
        console.log(`[🎉 ACCEPTED] ${lead.fullName} has accepted your connection request!`);
        await markAsConnected(lead, workbook, worksheet, targetPath);
      } else {
        console.log(`[PENDING] ${lead.fullName} has not accepted the invitation yet (or is still pending).`);
      }

      // Safe delay between profile lookups to avoid bot flags
      console.log(`[ACCEPTANCE] Waiting 10-15 seconds before next check...`);
      await delay(10000);

    } catch (err) {
      console.error(`[ERROR] Failed to process status check for ${lead.fullName}:`, err.message);
    }
  }

  await context.close();
  console.log(`\n========================================`);
  console.log(`[ACCEPTANCE] Finished status acceptance check!`);
  console.log(`========================================\n`);
}

main().catch(err => console.error(err));
