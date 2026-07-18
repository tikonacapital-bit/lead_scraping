require('dotenv').config();
const { chromium } = require('playwright');
const path = require('path');
const readline = require('readline');

// Random delay helper
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms + Math.random() * 1000));

// Setup console input reading
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const askQuestion = (query) => new Promise((resolve) => rl.question(query, resolve));

async function main() {
  const sessionPath = path.resolve(process.env.SESSION_PATH || './.session');
  const email = process.env.LINKDIN_EMAIL_ID || process.env.LINKEDIN_EMAIL_ID;
  const password = process.env.LINKDIN_PASSWORD || process.env.LINKEDIN_PASSWORD;

  console.log(`========================================================`);
  console.log(`LAUNCHING HEADLESS BROWSER FOR VPS LINKEDIN LOGIN`);
  console.log(`Session path: ${sessionPath}`);
  console.log(`========================================================`);

  const context = await chromium.launchPersistentContext(sessionPath, {
    headless: true,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--disable-blink-features=AutomationControlled'
    ],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 }
  });

  const page = await context.newPage();
  console.log('Checking current LinkedIn session status...');
  
  try {
    await page.goto('https://www.linkedin.com/feed', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await delay(3000);
  } catch (err) {
    console.log('Initial page navigation timed out. Retrying...');
    await page.goto('https://www.linkedin.com/feed', { waitUntil: 'domcontentloaded', timeout: 30000 });
  }

  let currentUrl = page.url();
  let pageTitle = await page.title();
  console.log(`Current URL: ${currentUrl}`);
  console.log(`Page Title: "${pageTitle}"`);

  if (currentUrl.includes('linkedin.com/feed') || currentUrl.includes('linkedin.com/feed/')) {
    console.log('✅ Already logged in successfully!');
    await context.close();
    process.exit(0);
  }

  console.log('Not logged in. Navigating to login page...');
  await page.goto('https://www.linkedin.com/login', { waitUntil: 'domcontentloaded' });
  await delay(2000);

  if (email && password) {
    console.log(`Logging in as: ${email}`);
    try {
      const emailSelector = '#username, input[name="session_key"], input[type="email"], input[type="text"]';
      const passwordSelector = '#password, input[name="session_password"], input[type="password"]';
      const submitSelector = 'button[type="submit"], button.btn__primary--large, button[aria-label="Sign in"]';

      // Wait for at least one element to be ready
      await page.waitForSelector(emailSelector, { timeout: 8000 });

      // Find and fill the visible email input
      const emailLocators = page.locator(emailSelector);
      const emailCount = await emailLocators.count();
      let emailFilled = false;
      for (let i = 0; i < emailCount; i++) {
        const loc = emailLocators.nth(i);
        if (await loc.isVisible()) {
          await loc.fill(email);
          emailFilled = true;
          break;
        }
      }
      if (!emailFilled) throw new Error('No visible email input found.');

      // Find and fill the visible password input
      await delay(800);
      const passwordLocators = page.locator(passwordSelector);
      const passwordCount = await passwordLocators.count();
      let passwordFilled = false;
      for (let i = 0; i < passwordCount; i++) {
        const loc = passwordLocators.nth(i);
        if (await loc.isVisible()) {
          await loc.fill(password);
          passwordFilled = true;
          break;
        }
      }
      if (!passwordFilled) throw new Error('No visible password input found.');

      // Find and click the visible submit button
      await delay(800);
      const submitLocators = page.locator(submitSelector);
      const submitCount = await submitLocators.count();
      let clicked = false;
      for (let i = 0; i < submitCount; i++) {
        const loc = submitLocators.nth(i);
        if (await loc.isVisible()) {
          await loc.click();
          clicked = true;
          break;
        }
      }
      if (!clicked) {
        // Fallback: press Enter key
        await page.keyboard.press('Enter');
      }

      console.log('Credentials submitted. Waiting for redirect/verification page...');
      await delay(6000);
    } catch (err) {
      console.log('Error filling credentials:', err.message);
    }
  } else {
    console.log('❌ ERROR: Credentials not found in your .env file! Please check LINKDIN_EMAIL_ID and LINKDIN_PASSWORD.');
    await context.close();
    process.exit(1);
  }

  currentUrl = page.url();
  pageTitle = await page.title();
  console.log(`Current URL after login: ${currentUrl}`);
  console.log(`Page Title: "${pageTitle}"`);

  // Check if LinkedIn is requesting an OTP / Verification code / Security check
  const isChallenge = currentUrl.includes('checkpoint/challenge') || 
                      currentUrl.includes('checkpoint/lg/login-challenge') || 
                      pageTitle.includes('Verification') || 
                      pageTitle.includes('Security Challenge');

  if (isChallenge) {
    console.log('\n⚠️ LinkedIn is requesting verification (Security Checkpoint / OTP / 2FA)!');
    
    // Save checkpoint screenshot
    const checkpointSc = path.resolve(__dirname, 'checkpoint.png');
    await page.screenshot({ path: checkpointSc });
    console.log(`Saved checkpoint screenshot to: ${checkpointSc}`);

    // Wait for the verification code input element
    let pinSelector = '';
    try {
      await page.waitForSelector('input[name="pin"], #input__email-verification, input[id="input__email-verification"]', { timeout: 8000 });
      pinSelector = 'input[name="pin"], #input__email-verification, input[id="input__email-verification"]';
    } catch (e) {
      // Fallback: Check for any text input
      const inputsCount = await page.locator('input[type="text"]').count();
      if (inputsCount > 0) {
        pinSelector = 'input[type="text"]';
      }
    }

    if (pinSelector) {
      const code = await askQuestion('\n👉 Please enter the verification code (OTP) sent by LinkedIn to your email/phone: ');
      
      console.log(`Entering code: ${code}`);
      await page.locator(pinSelector).first().fill(code.trim());
      await delay(1000);

      // Submit the verification code
      let submitSelector = 'button[type="submit"], #email-pin-submit-button, button#submit-code';
      try {
        await page.click(submitSelector);
      } catch (e) {
        await page.keyboard.press('Enter');
      }

      console.log('Submitted code. Waiting for LinkedIn home feed to load...');
      await delay(8000);

      currentUrl = page.url();
      pageTitle = await page.title();
      console.log(`Final URL: ${currentUrl}`);
      console.log(`Final Title: "${pageTitle}"`);

      if (currentUrl.includes('linkedin.com/feed') || currentUrl.includes('linkedin.com/feed/')) {
        console.log('✅ SUCCESS: Headless login completed successfully via OTP!');
      } else {
        const failSc = path.resolve(__dirname, 'login_failed.png');
        await page.screenshot({ path: failSc });
        console.log(`❌ FAILED: Still not logged in. Saved failure screenshot to: ${failSc}`);
      }
    } else {
      console.log('❌ Could not locate the verification input field on the page.');
    }
  } else if (currentUrl.includes('linkedin.com/feed') || currentUrl.includes('linkedin.com/feed/')) {
    console.log('✅ SUCCESS: Logged in directly without verification!');
  } else {
    const errorSc = path.resolve(__dirname, 'login_error.png');
    await page.screenshot({ path: errorSc });
    console.log(`❌ ERROR: Could not complete login. Check screenshot: ${errorSc}`);
  }

  await context.close();
  rl.close();
}

main().catch(err => {
  console.error('Fatal error during headless login:', err);
  rl.close();
});
