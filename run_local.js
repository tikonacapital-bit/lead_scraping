require('dotenv').config();
const { scrapeLinkedIn } = require('./scraper');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

// Search queries and configuration
const SEARCH_QUERIES = [
  "CIO Mumbai",
  "Chief Investment Officer Mumbai",
  "Equity Fund Manager Mumbai",
  "Equity Portfolio Manager Delhi",
  "CFO India",
  "CEO India",
  "CMO India",
  "Vice President India",
  "AVP India",
  "President India"
];
const MAX_ITEMS = 100;

// Path to Excel Tracker on Desktop
const EXCEL_PATH = path.resolve(
  process.env.USERPROFILE || process.env.HOME,
  'OneDrive/Desktop/LinkedIn_Tracker.xlsx'
);
const EXCEL_PATH_ALT = path.resolve(
  process.env.USERPROFILE || process.env.HOME,
  'Desktop/LinkedIn_Tracker.xlsx'
);

// Fallback search queries locations to empty array to make it fast
const LOCATIONS = [];

// Hunter.io email lookup disabled per user request

/**
 * Appends scraped leads to the Excel sheet starting at Row 12, preserving formatting
 */
function saveLeadsToExcel(leads) {
  let targetPath = EXCEL_PATH;

  // Choose the path that exists, or default to OneDrive/Desktop
  if (!fs.existsSync(targetPath) && fs.existsSync(EXCEL_PATH_ALT)) {
    targetPath = EXCEL_PATH_ALT;
  }

  console.log(`[EXCEL] Target path: ${targetPath}`);

  let workbook;
  let worksheet;
  const sheetName = 'LinkedIn Tracker';

  if (fs.existsSync(targetPath)) {
    console.log(`[EXCEL] Loading existing Excel workbook...`);
    workbook = XLSX.readFile(targetPath);
    // Find sheet by name or default to the first sheet
    let name = workbook.SheetNames.find(n => n.toLowerCase().includes('linkedin'));
    if (!name) name = workbook.SheetNames[0];
    worksheet = workbook.Sheets[name];
  } else {
    console.log(`[EXCEL] Workbook not found. Creating a new one...`);
    workbook = XLSX.utils.book_new();
    worksheet = { '!ref': 'B11:Q11' };
    workbook.SheetNames.push(sheetName);
    workbook.Sheets[sheetName] = worksheet;

    // Write headers at Row 11 (B11 to Q11)
    const headers = {
      B11: '#', C11: 'Full Name', D11: 'Job Title', E11: 'Company', F11: 'Status',
      G11: 'Date Added', H11: 'City', I11: 'LinkedIn URL', J11: 'Connection Sent',
      K11: 'Product Interest', L11: 'Plan Value (₹)', M11: 'Last Touchpoint',
      N11: 'Next Action', O11: 'Follow-up Date', P11: 'Category', Q11: 'Notes / Insights'
    };
    for (const key of Object.keys(headers)) {
      worksheet[key] = { t: 's', v: headers[key] };
    }
  }

  // Parse existing LinkedIn URLs to avoid duplicates
  const existingUrls = new Set();
  let range = XLSX.utils.decode_range(worksheet['!ref'] || 'B11:Q11');

  // Scan Column I (LinkedIn URL) from Row 12 onwards to find existing URLs
  for (let r = 11; r <= range.e.r; r++) {
    const cellRef = 'I' + (r + 1);
    const cell = worksheet[cellRef];
    if (cell && cell.v) {
      existingUrls.add(cell.v.toLowerCase().trim());
    }
  }

  // Find the first empty row starting from Row 12 (index 11)
  let targetRowIndex = 11;
  while (true) {
    const nameCell = worksheet['C' + (targetRowIndex + 1)];
    const urlCell = worksheet['I' + (targetRowIndex + 1)];
    if ((!nameCell || !nameCell.v) && (!urlCell || !urlCell.v)) {
      break;
    }
    targetRowIndex++;
  }

  console.log(`[EXCEL] First empty row identified: Row ${targetRowIndex + 1}`);

  let addedCount = 0;
  let serialNumber = targetRowIndex - 10; // Row 12 is serial #1

  for (const lead of leads) {
    const cleanUrl = lead.profileUrl.toLowerCase().trim();
    if (existingUrls.has(cleanUrl)) {
      console.log(`[EXCEL] Duplicate skipped: ${lead.fullName}`);
      continue;
    }

    const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).replace(/ /g, '-');
    const followUpDateStr = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).replace(/ /g, '-');

    const colMap = {
      B: serialNumber++,
      C: lead.fullName,
      D: lead.headline,
      E: lead.companyName,
      F: 'Contacted',
      G: dateStr,
      H: lead.location,
      I: lead.profileUrl,
      J: '',
      K: 'Undecided',
      L: '',
      M: 'Auto-added via local scraper',
      N: 'Send connection request',
      O: followUpDateStr,
      P: lead.category,
      Q: lead.draftMessage
    };

    // Write cells for this row
    for (const col of Object.keys(colMap)) {
      const cellRef = col + (targetRowIndex + 1);
      const val = colMap[col];
      worksheet[cellRef] = {
        t: typeof val === 'number' ? 'n' : 's',
        v: val !== undefined ? val : ''
      };
    }

    // Expand worksheet range to encompass the new row
    if (range.e.r < targetRowIndex) {
      range.e.r = targetRowIndex;
    }

    targetRowIndex++;
    addedCount++;
    existingUrls.add(cleanUrl);
  }

  // Update bounds
  worksheet['!ref'] = XLSX.utils.encode_range(range);

  if (addedCount > 0) {
    XLSX.writeFile(workbook, targetPath);
    console.log(`[EXCEL SUCCESS] Appended ${addedCount} new leads to ${targetPath}!`);
  } else {
    console.log(`[EXCEL INFO] No new leads to append.`);
  }

  return addedCount;
}

// Helper to clean strings
function cleanStr(str) {
  return (str || '').toLowerCase().trim();
}

const indianCities = ['mumbai', 'delhi', 'gurgaon', 'gurugram', 'bangalore', 'bengaluru', 'chennai', 'pune', 'hyderabad', 'kolkata', 'ahmedabad', 'noida'];

function classifyAndFormatLeads(leads) {
  const filtered = [];

  for (const lead of leads) {
    const headline = cleanStr(lead.headline);
    const location = cleanStr(lead.location);
    const firstName = lead.firstName || lead.fullName?.split(' ')[0] || '';

    // Restrict all leads to India
    const isIndia = location.includes('india') || indianCities.some(city => location.includes(city));
    if (!isIndia) {
      console.log(`[FILTER] Skipped (Not India): ${lead.fullName} (${lead.location})`);
      continue;
    }

    let category = null;
    let templateType = Math.random() < 0.5 ? 1 : 2;
    let draftMessage = '';

    // 1. Category 1: CIO, Fund/Portfolio Manager in specific cities
    const isCat1Title = headline.includes('chief investment officer') ||
      /\bcio\b/i.test(headline) ||
      headline.includes('equity fund manager') ||
      headline.includes('equity portfolio manager');

    const isCat1Location = ['mumbai', 'delhi', 'gurgaon', 'gurugram', 'bangalore', 'bengaluru', 'chennai', 'pune'].some(city => location.includes(city));

    if (isCat1Title && isCat1Location) {
      category = 'CAT-1';
      if (templateType === 1) {
        draftMessage = `Hi ${firstName}, I cover Indian equities in institutional research. Looking to connect with portfolio managers tracking this space. No pitch, just networking.`;
      } else {
        draftMessage = `Hi ${firstName}, I cover mid/smallcaps in equity research. Looking to connect with managers following Indian markets seriously. No pitch, just networking.`;
      }
    }

    // 2. Category 3: AVP, President (checked before VP to avoid mismatch)
    else if (
      headline.includes('assistant vice president') ||
      /\bavp\b/i.test(headline) ||
      (headline.includes('president') && !headline.includes('vice president') && !headline.includes('vp'))
    ) {
      category = 'CAT-3';
      if (templateType === 1) {
        draftMessage = `Hi ${firstName}, I work in institutional equity research. Looking to connect with finance professionals serious about markets & long-term investing.`;
      } else {
        draftMessage = `Hi ${firstName}, I'm in equity research focusing on mid/smallcap ideas. Looking to connect with driven professionals tracking Indian markets.`;
      }
    }

    // 3. Category 2: CFO, CEO, CMO, VP
    else if (
      headline.includes('chief financial officer') || /\bcfo\b/i.test(headline) ||
      headline.includes('chief executive officer') || /\bceo\b/i.test(headline) ||
      headline.includes('chief marketing officer') || /\bcmo\b/i.test(headline) ||
      headline.includes('vice president') || /\bvp\b/i.test(headline)
    ) {
      category = 'CAT-2';
      if (templateType === 1) {
        draftMessage = `Hi ${firstName}, I work in equity research. Always looking to connect with senior leaders focused on capital allocation & wealth creation. Just networking.`;
      } else {
        draftMessage = `Hi ${firstName}, I'm in equity research. Always looking to connect with CxOs & leaders building financial depth alongside their careers. Just networking.`;
      }
    }

    if (category) {
      console.log(`[CLASSIFY] Classified: ${lead.fullName} -> ${category}`);
      filtered.push({
        ...lead,
        category,
        draftMessage
      });
    } else {
      console.log(`[FILTER] Skipped (No Category match): ${lead.fullName} (${lead.headline})`);
    }
  }

  return filtered;
}

/**
 * Main Runner Function
 */
async function main() {
  console.log(`\n========================================`);
  console.log(`STARTING LOCAL SCRAPER RUNNER`);
  console.log(`Queries:`, SEARCH_QUERIES);
  console.log(`Max Items: ${MAX_ITEMS}`);
  console.log(`========================================\n`);

  try {
    // 1. Run the scraper
    const results = await scrapeLinkedIn({
      searchQueries: SEARCH_QUERIES,
      locations: LOCATIONS,
      maxItems: MAX_ITEMS
    });

    console.log(`\n[SCRAPER] Scraped ${results.length} raw leads.`);

    // 2. Filter and Classify leads
    console.log(`[SCRAPER] Classifying and filtering leads...`);
    const processedLeads = classifyAndFormatLeads(results);
    console.log(`[SCRAPER] Found ${processedLeads.length} matching leads.`);

    // 3. Save to Excel sheet or Google Sheets
    const added = await saveLeads(processedLeads);
    console.log(`\n========================================`);
    console.log(`FINISHED LOCAL RUNNER SUCCESSFULLY`);
    console.log(`Total Scraped: ${results.length}`);
    console.log(`Category-matched Added: ${added}`);
    console.log(`========================================\n`);

  } catch (error) {
    console.error(`\n[FATAL RUNNER ERROR]:`, error.message);
  }
}

/**
 * Directs lead saving to Google Sheets if GOOGLE_SHEET_URL is configured,
 * otherwise falls back to saving in local Excel tracker.
 */
async function saveLeads(leads) {
  const googleSheetUrl = process.env.GOOGLE_SHEET_URL;
  if (googleSheetUrl && googleSheetUrl.trim() !== '') {
    console.log(`[OUTREACH] Deployed GOOGLE_SHEET_URL detected. Directing to Google Sheets...`);
    try {
      const response = await fetch(googleSheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'appendLeads', leads })
      });
      if (!response.ok) {
        throw new Error(`Web app returned status ${response.status}`);
      }
      const result = await response.json();
      if (result.error) {
        throw new Error(result.error);
      }
      console.log(`[SUCCESS] Google Sheets Sync Completed: Appended ${result.addedCount} new leads.`);
      return result.addedCount || 0;
    } catch (err) {
      console.error(`[WARN] Google Sheets sync failed. Falling back to local Excel writing...`);
      console.error(`Reason: ${err.message}`);
    }
  }
  return saveLeadsToExcel(leads);
}

main();
