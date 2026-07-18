require('dotenv').config();
const { chromium } = require('playwright');
const path = require('path');

// Helper to delay execution with some randomness
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms + Math.random() * 500));

async function main() {
  const sessionPath = path.resolve(process.env.SESSION_PATH || './.session');
  // Support both LINKDIN_EMAIL_ID and LINKEDIN_EMAIL_ID (handling typos)
  const email = process.env.LINKDIN_EMAIL_ID || process.env.LINKEDIN_EMAIL_ID;
  const password = process.env.LINKDIN_PASSWORD || process.env.LINKEDIN_PASSWORD;

  console.log(`========================================================`);
  console.log(`LAUNCHING BROWSER FOR AUTOMATED LINKEDIN SESSION INITIALIZATION`);
  console.log(`Session path: ${sessionPath}`);
  console.log(`========================================================`);

  const context = await chromium.launchPersistentContext(sessionPath, {
    headless: false,
    viewport: null,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--start-maximized',
      '--disable-blink-features=AutomationControlled'
    ],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  });

  const page = await context.newPage();
  console.log('Navigating to LinkedIn login page...');
  await page.goto('https://www.linkedin.com/login');

  if (email && password) {
    console.log(`Credentials found. Logging in as: ${email}`);
    try {
      await page.waitForSelector('#username', { timeout: 8000 });
      await page.fill('#username', email);
      await delay(600);
      await page.fill('#password', password);
      await delay(600);
      
      console.log('Submitting credentials...');
      await page.click('button[type="submit"]');
    } catch (err) {
      console.log('Could not find login form fields or autofill failed. Please enter details manually.');
    }
  } else {
    console.log('No credentials found in .env file. Please enter details manually.');
  }

  console.log('\nWaiting for login to complete (navigating to home feed)...');
  console.log('👉 Note: If LinkedIn displays a CAPTCHA, SMS code, or Email verification, please solve it inside the browser window.');

  // Set up event handler in case user closes browser manually before the script does
  let browserClosed = false;
  context.on('close', () => {
    browserClosed = true;
    console.log('\n[SUCCESS] Browser closed. Session saved.');
    process.exit(0);
  });

  // Poll URL and wait for feed
  try {
    let attempts = 0;
    const maxAttempts = 120; // 2 minutes (120 * 1 second)
    while (attempts < maxAttempts && !browserClosed) {
      const currentUrl = page.url();
      if (currentUrl.includes('linkedin.com/feed') || currentUrl.includes('linkedin.com/feed/')) {
        console.log('\n[SUCCESS] Successfully logged in and reached LinkedIn home feed!');
        console.log('Saving session context and shutting down browser...');
        await delay(3000); // Give cookies a moment to settle
        if (!browserClosed) {
          await context.close();
        }
        process.exit(0);
      }
      await delay(1000);
      attempts++;
    }
    
    if (!browserClosed) {
      console.log('\n[TIMEOUT] Did not reach feed page within 2 minutes.');
      console.log('Please finish logging in manually. Once logged in, close the browser window to save the session.');
    }
  } catch (err) {
    console.error('[ERROR] Error waiting for session verification:', err.message);
  }
}

main().catch(err => {
  console.error('[ERROR] Failed in session helper:', err);
});
