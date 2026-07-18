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
 * Fetches unsent leads from Google Sheet if configured, otherwise scans local Excel.
 */
async function getUnsentLeads(workbook, worksheet) {
  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  if (googleSheetUrl && googleSheetUrl.trim() !== '') {
    console.log(`[OUTREACH] GOOGLE_SHEET_URL detected. Fetching unsent leads from Google Sheet...`);
    try {
      const response = await fetch(googleSheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'getUnsent' })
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
    console.error(`[OUTREACH] [ERROR] Could not load Excel tracker fallback.`);
    return [];
  }

  const range = XLSX.utils.decode_range(targetWorksheet['!ref'] || 'B11:Q11');
  const unsentLeads = [];
  for (let r = 11; r <= range.e.r; r++) {
    const nameCell = targetWorksheet['C' + (r + 1)]?.v;
    const urlCell = targetWorksheet['I' + (r + 1)]?.v;
    const sentCell = targetWorksheet['J' + (r + 1)]?.v;
    const messageCell = targetWorksheet['Q' + (r + 1)]?.v;

    if (urlCell && messageCell && (!sentCell || sentCell === '')) {
      unsentLeads.push({
        rowIndex: r,
        fullName: nameCell || 'Unknown Name',
        profileUrl: urlCell,
        message: messageCell
      });
    }
  }
  return unsentLeads;
}

/**
 * Updates lead status in Google Sheet if configured, otherwise writes to local Excel.
 */
async function updateLeadStatus(lead, status, workbook, worksheet, targetPath) {
  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  if (googleSheetUrl && googleSheetUrl.trim() !== '') {
    try {
      const response = await fetch(googleSheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'updateRow', rowIndex: lead.rowIndex, status })
      });
      if (!response.ok) {
        throw new Error(`Web app returned status ${response.status}`);
      }
      const data = await response.json();
      if (data.error) {
        throw new Error(data.error);
      }
      console.log(`[GOOGLE SHEETS] Updated status for ${lead.fullName} to: ${status}`);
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

  targetWs['J' + (lead.rowIndex + 1)] = { t: 's', v: status };
  try {
    XLSX.writeFile(targetWb, tPath);
    console.log(`[EXCEL] Marked ${lead.fullName} as ${status} in local Excel.`);
  } catch (excelErr) {
    if (excelErr.code === 'EBUSY' || excelErr.message.includes('busy or locked')) {
      console.error(`\n[CRITICAL EXCEL ERROR]: Could not update Excel because it is open!`);
      console.error(`👉 PLEASE CLOSE 'LinkedIn_Tracker.xlsx' in Microsoft Excel and run again.\n`);
    }
    throw excelErr;
  }
}

// Helper to get local excel path
function getExcelPath() {
  const EXCEL_PATH = path.resolve(process.env.USERPROFILE || process.env.HOME, 'OneDrive/Desktop/LinkedIn_Tracker.xlsx');
  const EXCEL_PATH_ALT = path.resolve(process.env.USERPROFILE || process.env.HOME, 'Desktop/LinkedIn_Tracker.xlsx');
  return (!fs.existsSync(EXCEL_PATH) && fs.existsSync(EXCEL_PATH_ALT)) ? EXCEL_PATH_ALT : EXCEL_PATH;
}

async function main() {
  let targetPath = EXCEL_PATH;
  if (!fs.existsSync(targetPath) && fs.existsSync(EXCEL_PATH_ALT)) {
    targetPath = EXCEL_PATH_ALT;
  }

  // Check if we need local excel fallback. If not, workbook loading is optional.
  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  let workbook = null;
  let worksheet = null;

  if (!googleSheetUrl || googleSheetUrl.trim() === '') {
    if (!fs.existsSync(targetPath)) {
      console.error(`[OUTREACH] Excel tracker not found at: ${targetPath}`);
      return;
    }
    console.log(`[OUTREACH] Loading Excel tracker: ${targetPath}`);
    workbook = XLSX.readFile(targetPath);
    let name = workbook.SheetNames.find(n => n.toLowerCase().includes('linkedin'));
    if (!name) name = workbook.SheetNames[0];
    worksheet = workbook.Sheets[name];
  }

  const unsentLeads = await getUnsentLeads(workbook, worksheet);
  console.log(`[OUTREACH] Found ${unsentLeads.length} unsent leads.`);

  if (unsentLeads.length === 0) {
    console.log('[OUTREACH] No pending connection requests. Exiting.');
    return;
  }

  // Safety Limit: process a maximum of 5 leads per test run
  const limit = 5;
  const targetLeads = unsentLeads.slice(0, limit);
  console.log(`[OUTREACH] Processing first ${targetLeads.length} leads for this run to maintain account safety...`);

  const sessionPath = path.resolve(process.env.SESSION_PATH || './.session');
  console.log(`[OUTREACH] Launching headed browser using session context...`);

  // Launch browser with the saved LinkedIn session context
  const context = await chromium.launchPersistentContext(sessionPath, {
    headless: false, // Run in HEADED mode so you can see it sending the messages!
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--disable-blink-features=AutomationControlled'
    ],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 }
  });

  const page = await context.newPage();

  // Helper to extract a search keyword for the name (skipping titles like Dr., Mr.)
  function getSearchName(fullName) {
    const words = fullName.split(/\s+/).map(w => w.replace(/[^a-zA-Z0-9]/g, '')).filter(w => w.length > 0);
    const prefixes = ['dr', 'mr', 'ms', 'mrs', 'prof', 'er'];
    if (words.length > 1 && prefixes.includes(words[0].toLowerCase())) {
      return words[1];
    }
    return words[0] || '';
  }

  for (const lead of targetLeads) {
    console.log(`\n----------------------------------------`);
    console.log(`[OUTREACH] Navigating to: ${lead.fullName}`);
    console.log(`[OUTREACH] Profile: ${lead.profileUrl}`);

    try {
      await page.goto(lead.profileUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(4000); // Wait for page to load fully

      // Check if connection is already pending or sent
      const pageContent = await page.textContent('body');
      if (pageContent.includes('Pending') || pageContent.includes('Invitation sent')) {
        console.log(`[OUTREACH] Invitation is already pending. Updating status.`);
        await updateLeadStatus(lead, 'Pending', workbook, worksheet, targetPath);
        continue;
      }

      // Step 1: Locate the top card containing the owner's name heading
      const searchName = getSearchName(lead.fullName);
      console.log(`[OUTREACH] Searching for name card matching: "${searchName}"`);
      
      let nameHeading = page.locator('h2, h1').filter({ hasText: searchName }).first();
      let topCard = nameHeading.locator('xpath=./ancestor::section').first();
      let topCardExists = await topCard.count() > 0;

      if (!topCardExists) {
        console.log(`[OUTREACH] [WARN] Scoped card not found by name. Falling back to first section.`);
        topCard = page.locator('main section').first();
        topCardExists = await topCard.count() > 0;
      }

      if (!topCardExists) {
        throw new Error('Could not locate profile top card section');
      }

      // Step 2: Find the main "Connect" button inside the top card area
      let connectBtn = null;
      const topCardButtons = topCard.locator('button');
      const buttonCount = await topCardButtons.count();
      console.log(`[OUTREACH] Found ${buttonCount} buttons in the profile top card area.`);

      for (let i = 0; i < buttonCount; i++) {
        const btn = topCardButtons.nth(i);
        const text = (await btn.innerText() || '').trim();
        const ariaLabel = (await btn.getAttribute('aria-label') || '').trim();
        const isVisible = await btn.isVisible();

        if (isVisible && text.toLowerCase() === 'connect') {
          // Double check to avoid matching "Connect" buttons in sidebars if the ancestor was too broad
          if (ariaLabel && !ariaLabel.toLowerCase().includes(searchName.toLowerCase())) {
            continue;
          }
          connectBtn = btn;
          console.log(`[OUTREACH] Found direct Connect button!`);
          break;
        }
      }

      // Step 3: If no direct Connect button, check the "More" dropdown
      if (!connectBtn) {
        console.log('[OUTREACH] Direct Connect button not found. Checking "More" dropdown...');
        let moreBtn = null;

        for (let i = 0; i < buttonCount; i++) {
          const btn = topCardButtons.nth(i);
          const text = (await btn.innerText() || '').trim();
          const ariaLabel = (await btn.getAttribute('aria-label') || '').trim();
          const isVisible = await btn.isVisible();

          if (isVisible && (text.toLowerCase().includes('more') || ariaLabel.toLowerCase().includes('more'))) {
            moreBtn = btn;
            break;
          }
        }

        if (moreBtn) {
          console.log('[OUTREACH] Clicking "More" button...');
          await moreBtn.scrollIntoViewIfNeeded();
          await moreBtn.click({ force: true });
          await delay(2000);

          // Find the "Connect" option inside the dropdown menu (which renders globally on the page)
          const menuItems = page.locator('[role="menuitem"], .artdeco-dropdown__item');
          const menuCount = await menuItems.count();
          for (let i = 0; i < menuCount; i++) {
            const text = await menuItems.nth(i).innerText();
            if (text && text.trim().toLowerCase().includes('connect')) {
              connectBtn = menuItems.nth(i);
              break;
            }
          }
        }
      }

      if (connectBtn) {
        console.log('[OUTREACH] Clicking connection button...');
        await connectBtn.scrollIntoViewIfNeeded();
        // Use force click to bypass any overlay/header/chat interception issues
        await connectBtn.click({ force: true });
        await delay(2500);

        // Step 4: Handle the popup modal dialog
        try {
          const modal = page.locator('[role="dialog"], .artdeco-modal');
          
          // Check if the Premium upsell dialog popped up immediately instead of the normal "Add a note" modal
          const premiumTitle = modal.locator('h2:has-text("Send unlimited"), h2:has-text("Premium")').first();
          const isPremiumUpsell = await premiumTitle.count() > 0 && await premiumTitle.isVisible();

          if (isPremiumUpsell) {
            console.log(`[OUTREACH] ⚠️ LinkedIn Premium Upsell modal detected (out of free notes). Sending request without a note...`);
            
            // Close the upsell dialog using Escape
            await page.keyboard.press('Escape');
            await delay(1500);

            // Now, look for the "Send without a note" button or fallback popup
            const fallbackModal = page.locator('[role="dialog"], .artdeco-modal');
            const sendWithoutNote = fallbackModal.locator('button[aria-label="Send without a note"], button:has-text("Send without a note")').first();
            const countS = await sendWithoutNote.count();
            if (countS > 0 && await sendWithoutNote.isVisible()) {
              await sendWithoutNote.click({ force: true });
              console.log(`[SUCCESS] Sent connection request without note.`);
            } else {
              // Try clicking the primary blue "Send" button on the outer confirmation if visible
              const outerSend = page.locator('button[aria-label="Send"], button:has-text("Send")').first();
              if (await outerSend.count() > 0 && await outerSend.isVisible()) {
                await outerSend.click({ force: true });
                console.log(`[SUCCESS] Sent connection request.`);
              } else {
                throw new Error('Could not find Send confirmation buttons after dismissing Premium modal');
              }
            }
          } else {
            // Normal Note Flow
            const addNoteBtn = modal.locator('button[aria-label="Add a note"], button:has-text("Add a note")').first();
            await addNoteBtn.waitFor({ state: 'visible', timeout: 4000 });
            await addNoteBtn.click({ force: true });
            await delay(1500);

            // Find the text area box inside the modal
            const textarea = modal.locator('textarea[name="message"], textarea#custom-message, #custom-message').first();
            await textarea.waitFor({ state: 'visible', timeout: 4000 });

            console.log(`[OUTREACH] Filling custom outreach message...`);
            let noteMessage = lead.message || '';
            if (noteMessage.length > 200) {
              console.log(`[OUTREACH] [WARN] Note length is ${noteMessage.length} characters (exceeds 200 limit). Truncating message safely.`);
              noteMessage = noteMessage.substring(0, 197) + '...';
            }
            await textarea.fill(noteMessage);
            await delay(1500);

            // Click the send button inside the modal
            const sendBtn = modal.locator('button[aria-label="Send"], button:has-text("Send")').first();
            await sendBtn.click({ force: true });
            console.log(`[SUCCESS] Connection request with note sent to ${lead.fullName}!`);
          }
        } catch (noteErr) {
          // Fallback catch-all to dismiss dialogs and send without a note
          console.log(`[OUTREACH] Note modal flow interrupted: ${noteErr.message}`);
          console.log(`[OUTREACH] Attempting final bypass to send without a note...`);
          
          await page.keyboard.press('Escape');
          await delay(1500);

          const modal = page.locator('[role="dialog"], .artdeco-modal');
          const sendWithoutNote = modal.locator('button[aria-label="Send without a note"], button:has-text("Send without a note")').first();
          const countS = await sendWithoutNote.count();
          if (countS > 0 && await sendWithoutNote.isVisible()) {
            await sendWithoutNote.click({ force: true });
            console.log(`[SUCCESS] Sent connection request without note.`);
          } else {
            // Dismiss remaining modal if stuck
            await page.keyboard.press('Escape');
            await delay(1000);
            throw new Error('Failed to complete connection invitation: ' + noteErr.message);
          }
        }

        // Step 5: Record success
        const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).replace(/ /g, '-');
        await updateLeadStatus(lead, `Sent ${dateStr}`, workbook, worksheet, targetPath);

        // Wait a safe human-like delay before processing the next profile
        console.log('[OUTREACH] Waiting 30-45 seconds to remain safe...');
        await delay(30000);

      } else {
        console.log(`[OUTREACH] ❌ Could not locate "Connect" option for ${lead.fullName}. (They may have connections disabled or already pending).`);
        await updateLeadStatus(lead, 'Skipped', workbook, worksheet, targetPath);
      }

    } catch (err) {
      console.error(`[ERROR] Failed to process ${lead.fullName}:`, err.message);
    }
  }

  await context.close();
  console.log(`\n========================================`);
  console.log(`[OUTREACH] Finished current connection request queue!`);
  console.log(`========================================\n`);
}

main().catch(err => console.error(err));
