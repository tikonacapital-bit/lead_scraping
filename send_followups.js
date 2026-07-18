require('dotenv').config();
const { chromium } = require('playwright');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

// Path to Excel Tracker on Desktop (fallback)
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

// Command line or env check for dry-run mode
const isDryRun = process.argv.includes('--dry-run') || process.env.DRY_RUN === 'true';

/**
 * Helper to get local excel path
 */
function getExcelPath() {
  const EXCEL_PATH = path.resolve(process.env.USERPROFILE || process.env.HOME, 'OneDrive/Desktop/LinkedIn_Tracker.xlsx');
  const EXCEL_PATH_ALT = path.resolve(process.env.USERPROFILE || process.env.HOME, 'Desktop/LinkedIn_Tracker.xlsx');
  return (!fs.existsSync(EXCEL_PATH) && fs.existsSync(EXCEL_PATH_ALT)) ? EXCEL_PATH_ALT : EXCEL_PATH;
}

/**
 * Parses date in dd-MMM-yy format (e.g. 20-Jun-26)
 */
function parseSheetDate(dateStr) {
  if (!dateStr) return null;
  if (dateStr instanceof Date) return dateStr;
  
  const parts = dateStr.toString().split('-');
  if (parts.length === 3) {
    const day = parseInt(parts[0], 10);
    const monthStr = parts[1].toLowerCase();
    const yearPart = parseInt(parts[2], 10);
    const months = {
      jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
      jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
    };
    const month = months[monthStr.substring(0, 3)];
    if (month !== undefined && !isNaN(day) && !isNaN(yearPart)) {
      const year = yearPart < 100 ? 2000 + yearPart : yearPart;
      return new Date(year, month, day);
    }
  }
  
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Formats date into dd-MMM-yy format
 */
function formatSheetDate(date) {
  const day = String(date.getDate()).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[date.getMonth()];
  const year = String(date.getFullYear()).substring(2);
  return `${day}-${month}-${year}`;
}

/**
 * Fetches connected leads from Google Sheet or local Excel fallback.
 */
async function getConnectedLeads(workbook, worksheet) {
  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  if (googleSheetUrl && googleSheetUrl.trim() !== '') {
    console.log(`[FOLLOWUP] GOOGLE_SHEET_URL detected. Fetching connected leads from Google Sheet...`);
    try {
      const response = await fetch(googleSheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'getConnectedLeads' })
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
    console.error(`[FOLLOWUP] [ERROR] Could not load Excel tracker fallback.`);
    return [];
  }

  const range = XLSX.utils.decode_range(targetWorksheet['!ref'] || 'B11:Q11');
  const connectedLeads = [];
  for (let r = 11; r <= range.e.r; r++) {
    const nameCell = targetWorksheet['C' + (r + 1)]?.v;
    const statusCell = targetWorksheet['F' + (r + 1)]?.v;
    const urlCell = targetWorksheet['I' + (r + 1)]?.v;
    const sentCell = targetWorksheet['J' + (r + 1)]?.v;
    const lastTouchCell = targetWorksheet['M' + (r + 1)]?.v;
    const nextActionCell = targetWorksheet['N' + (r + 1)]?.v;
    const followUpDateCell = targetWorksheet['O' + (r + 1)]?.v;
    const categoryCell = targetWorksheet['P' + (r + 1)]?.v;

    const isConnected = (statusCell && statusCell.toString().toLowerCase().trim() === 'connected') ||
                        (sentCell && sentCell.toString().toLowerCase().trim() === 'connected');

    if (urlCell && isConnected) {
      connectedLeads.push({
        rowIndex: r,
        fullName: nameCell || 'Unknown Name',
        profileUrl: urlCell,
        status: statusCell || sentCell,
        category: categoryCell || 'CAT-2',
        lastTouchpoint: lastTouchCell || '',
        nextAction: nextActionCell || '',
        followUpDate: followUpDateCell || ''
      });
    }
  }
  return connectedLeads;
}

/**
 * Updates status and columns in Google Sheet or local Excel.
 */
async function updateLead(lead, updatesMap, workbook, worksheet, targetPath) {
  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  if (googleSheetUrl && googleSheetUrl.trim() !== '') {
    try {
      const colMapping = {
        'F': 6,
        'J': 10,
        'M': 13,
        'N': 14,
        'O': 15
      };
      const updates = {};
      for (const colLetter of Object.keys(updatesMap)) {
        const colNum = colMapping[colLetter];
        if (colNum) {
          updates[colNum] = updatesMap[colLetter];
        }
      }
      
      const response = await fetch(googleSheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateRow',
          rowIndex: lead.rowIndex,
          updates
        })
      });
      if (!response.ok) {
        throw new Error(`Web app returned status ${response.status}`);
      }
      const data = await response.json();
      if (data.error) {
        throw new Error(data.error);
      }
      console.log(`[GOOGLE SHEETS] Updated columns for ${lead.fullName}: ${JSON.stringify(updatesMap)}`);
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

  for (const colLetter of Object.keys(updatesMap)) {
    const cellRef = colLetter + (lead.rowIndex + 1);
    targetWs[cellRef] = { t: 's', v: updatesMap[colLetter] };
  }

  try {
    XLSX.writeFile(targetWb, tPath);
    console.log(`[EXCEL] Updated columns for ${lead.fullName} in local Excel: ${JSON.stringify(updatesMap)}`);
  } catch (excelErr) {
    if (excelErr.code === 'EBUSY' || excelErr.message.includes('busy or locked')) {
      console.error(`\n[CRITICAL EXCEL ERROR]: Could not update Excel because it is open!`);
      console.error(`👉 PLEASE CLOSE 'LinkedIn_Tracker.xlsx' in Microsoft Excel and run again.\n`);
    }
    throw excelErr;
  }
}

/**
 * Returns the follow-up message text based on lead category and step number.
 */
function getFollowUpMessage(category, step, fullName) {
  const firstName = fullName.split(/\s+/)[0] || '';
  
  const templates = {
    'CAT-1': {
      1: `Hi ${firstName}, hope you're having a good week. I recently compiled a list of under-covered mid-caps in India showing strong capital allocation trends. Would love to share the list with you if you're interested. Let me know!`,
      2: `Hi ${firstName}, just following up on this. No pressure at all, just thought it might be relevant to your portfolio tracking. Let me know if you'd like a quick look.`
    },
    'CAT-2': {
      1: `Hi ${firstName}, glad to connect. I publish a bi-weekly newsletter on capital allocation strategies and corporate wealth trends of top Indian executives. Let me know if I can email you the latest edition!`,
      2: `Hi ${firstName}, checking if you got a chance to see my last message. Would love to get your thoughts on corporate wealth strategies in India. Let me know if you'd like the latest copy.`
    },
    'CAT-3': {
      1: `Hi ${firstName}, good to connect. I'm doing a brief survey of senior finance leaders in India regarding their investment priorities for 2026. Would love to get your quick input (takes 30 seconds) if you're open to it.`,
      2: `Hi ${firstName}, following up to see if you could share your quick perspective on the market outlook for this quarter. Let me know if you're open to a brief chat.`
    }
  };

  const cat = templates[category] ? category : 'CAT-2';
  return templates[cat][step] || '';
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
  console.log(`\n========================================`);
  console.log(`STARTING AUTOMATED FOLLOW-UP RUNNER`);
  if (isDryRun) {
    console.log(`👉 DRY RUN MODE DETECTED: No messages will be sent, no tracker updates written.`);
  }
  console.log(`========================================\n`);

  let targetPath = EXCEL_PATH;
  if (!fs.existsSync(targetPath) && fs.existsSync(EXCEL_PATH_ALT)) {
    targetPath = EXCEL_PATH_ALT;
  }

  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  let workbook = null;
  let worksheet = null;

  if (!googleSheetUrl || googleSheetUrl.trim() === '') {
    if (!fs.existsSync(targetPath)) {
      console.error(`[FOLLOWUP] Excel tracker not found at: ${targetPath}`);
      return;
    }
    console.log(`[FOLLOWUP] Loading Excel tracker: ${targetPath}`);
    workbook = XLSX.readFile(targetPath);
    let name = workbook.SheetNames.find(n => n.toLowerCase().includes('linkedin'));
    if (!name) name = workbook.SheetNames[0];
    worksheet = workbook.Sheets[name];
  }

  const connectedLeads = await getConnectedLeads(workbook, worksheet);
  console.log(`[FOLLOWUP] Found ${connectedLeads.length} connected leads total.`);

  // Filter leads ready for processing
  const eligibleLeads = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (const lead of connectedLeads) {
    if (lead.status === 'Replied' || lead.nextAction === 'Reply manually' || lead.nextAction === 'None / Stop') {
      continue;
    }
    
    if (lead.followUpDate) {
      const followUpDate = parseSheetDate(lead.followUpDate);
      if (followUpDate && followUpDate > today) {
        continue;
      }
    }
    
    eligibleLeads.push(lead);
  }

  console.log(`[FOLLOWUP] Found ${eligibleLeads.length} leads eligible for reply check / follow-up.`);
  if (eligibleLeads.length === 0) {
    console.log('[FOLLOWUP] No eligible leads to process. Exiting.');
    return;
  }

  // Safety Limit: process max 5 leads per execution
  const limit = 5;
  const targetLeads = eligibleLeads.slice(0, limit);
  console.log(`[FOLLOWUP] Processing first ${targetLeads.length} eligible leads for safety...`);

  const sessionPath = path.resolve(process.env.SESSION_PATH || './.session');
  console.log(`[FOLLOWUP] Launching persistent browser...`);

  const context = await chromium.launchPersistentContext(sessionPath, {
    headless: false, // headed mode so user can see
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--disable-blink-features=AutomationControlled'],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 }
  });

  const page = await context.newPage();

  for (const lead of targetLeads) {
    console.log(`\n----------------------------------------`);
    console.log(`[FOLLOWUP] Navigating to: ${lead.fullName}`);
    console.log(`[FOLLOWUP] Profile: ${lead.profileUrl}`);

    try {
      await page.goto(lead.profileUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(4000); // Wait for page to load fully

      // Step 1: Locate the top card containing the owner's name heading
      const searchName = getSearchName(lead.fullName);
      
      let nameHeading = page.locator('h2, h1').filter({ hasText: searchName }).first();
      let topCard = nameHeading.locator('xpath=./ancestor::section').first();
      let topCardExists = await topCard.count() > 0;

      if (!topCardExists) {
        topCard = page.locator('main section').first();
        topCardExists = await topCard.count() > 0;
      }

      if (!topCardExists) {
        throw new Error('Could not locate profile top card section');
      }

      // Step 2: Find "Message" button inside top card
      let messageBtn = null;
      const topCardButtons = topCard.locator('button');
      const buttonCount = await topCardButtons.count();

      for (let i = 0; i < buttonCount; i++) {
        const btn = topCardButtons.nth(i);
        const text = (await btn.innerText() || '').trim().toLowerCase();
        const ariaLabel = (await btn.getAttribute('aria-label') || '').trim();
        const isVisible = await btn.isVisible();

        if (isVisible && text === 'message') {
          if (ariaLabel && !ariaLabel.toLowerCase().includes(searchName.toLowerCase())) {
            continue;
          }
          messageBtn = btn;
          break;
        }
      }

      // Fallback page-wide Message button
      if (!messageBtn) {
        const pageButtons = page.locator('main button');
        const pageBtnCount = await pageButtons.count();
        for (let i = 0; i < pageBtnCount; i++) {
          const btn = pageButtons.nth(i);
          const text = (await btn.innerText() || '').trim().toLowerCase();
          const isVisible = await btn.isVisible();
          if (isVisible && text === 'message') {
            messageBtn = btn;
            break;
          }
        }
      }

      // Step 3: Locate or click Message bubble
      let bubble = page.locator('.msg-overlay-conversation-bubble').filter({ hasText: searchName }).first();
      const isBubbleVisible = await bubble.count() > 0 && await bubble.isVisible();

      if (!isBubbleVisible) {
        if (messageBtn) {
          console.log('[FOLLOWUP] Clicking Message button...');
          await messageBtn.scrollIntoViewIfNeeded();
          await messageBtn.click({ force: true });
          await delay(3000);
          bubble = page.locator('.msg-overlay-conversation-bubble').filter({ hasText: searchName }).first();
        } else {
          throw new Error('Message button not found on profile page. Connections might be restricted.');
        }
      }

      if (await bubble.count() === 0) {
        throw new Error('Could not open conversation bubble overlay.');
      }

      // Expand bubble if minimized
      const textboxSelector = '[role="textbox"], textarea, .msg-form__contenteditable';
      const textbox = bubble.locator(textboxSelector).first();
      if (await textbox.count() === 0 || !await textbox.isVisible()) {
        console.log(`[FOLLOWUP] Bubble is minimized. Clicking header to expand...`);
        const header = bubble.locator('header').first();
        await header.click({ force: true });
        await delay(2000);
      }

      // Step 4: Check conversation history
      // Check for incoming messages (others) vs our sent messages (self)
      const leadMessagesCount = await bubble.locator('.msg-s-message-group--profile-sender').count();
      const hasReplied = leadMessagesCount > 0;

      if (hasReplied) {
        console.log(`[🎉 REPLIED] Lead ${lead.fullName} has replied to your message!`);
        if (!isDryRun) {
          await updateLead(lead, {
            'F': 'Replied',
            'N': 'Reply manually',
            'M': 'Detected reply in chat history'
          }, workbook, worksheet, targetPath);
        } else {
          console.log(`[DRY RUN] Would update ${lead.fullName} to 'Replied' status.`);
        }
        continue;
      }

      // Determine follow-up stage by counting how many message groups we have sent
      const ourSentGroupsCount = await bubble.locator('.msg-s-message-group--self').count();
      console.log(`[FOLLOWUP] Messages sent by you in this thread: ${ourSentGroupsCount}`);

      let step = 0;
      if (ourSentGroupsCount === 0 || ourSentGroupsCount === 1) {
        step = 1; // Send Follow-up 1
      } else if (ourSentGroupsCount === 2) {
        step = 2; // Send Follow-up 2
      } else {
        step = 3; // Finished sequence
      }

      if (step === 3) {
        console.log(`[FOLLOWUP] Lead ${lead.fullName} already received invite + 2 follow-ups. Stopping sequence.`);
        if (!isDryRun) {
          await updateLead(lead, {
            'N': 'None / Stop',
            'M': 'Completed follow-up sequence (no reply)'
          }, workbook, worksheet, targetPath);
        }
        continue;
      }

      const messageText = getFollowUpMessage(lead.category, step, lead.fullName);
      if (!messageText) {
        console.log(`[FOLLOWUP] No message template found for Step ${step} in category ${lead.category}.`);
        continue;
      }

      console.log(`[FOLLOWUP] Message to send (Step ${step}): "${messageText}"`);

      if (isDryRun) {
        console.log(`[DRY RUN] Message would have been typed and sent to ${lead.fullName}.`);
      } else {
        console.log(`[FOLLOWUP] Typing message...`);
        const inputField = bubble.locator(textboxSelector).first();
        await inputField.waitFor({ state: 'visible', timeout: 5000 });
        await inputField.focus();
        await inputField.fill(messageText);
        await delay(1500);

        console.log(`[FOLLOWUP] Clicking Send...`);
        const sendBtn = bubble.locator('button[type="submit"], button:has-text("Send")').first();
        await sendBtn.waitFor({ state: 'visible', timeout: 5000 });
        await sendBtn.click({ force: true });
        await delay(3000);

        // Schedule next check in 3 days
        const nextDateStr = formatSheetDate(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
        await updateLead(lead, {
          'M': `Sent Follow-up ${step}`,
          'N': 'Check for replies',
          'O': nextDateStr
        }, workbook, worksheet, targetPath);

        console.log(`[SUCCESS] Sent Follow-up ${step} to ${lead.fullName}. Next action scheduled: ${nextDateStr}`);
      }

      // Human-like pause before next profile lookup
      console.log(`[FOLLOWUP] Waiting 30-45 seconds to remain safe...`);
      await delay(30000);

    } catch (err) {
      console.error(`[ERROR] Failed to process follow-up for ${lead.fullName}:`, err.message);
    }
  }

  await context.close();
  console.log(`\n========================================`);
  console.log(`[FOLLOWUP] Finished automated follow-up queue!`);
  console.log(`========================================\n`);
}

main().catch(err => console.error(err));
