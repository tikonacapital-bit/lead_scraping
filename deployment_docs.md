# 🌐 Tikona Capital - Scraper Deployment Documentation

Your LinkedIn scraper service is currently deployed on your VPS server. Below are the details of the deployment and a guide on how to manage, update, and run it.

---

## 📍 Deployment Details

* **VPS Public IP:** `72.61.226.16`
* **Scraper Service Port:** `3005`
* **Scrape Endpoint:** `http://72.61.226.16:3005/scrape`
* **Health Check Endpoint:** `http://72.61.226.16:3005/health`

---

## 🔑 Accessing the VPS

To connect to your VPS, open your terminal (PowerShell, Command Prompt, or Git Bash) and run:

```bash
ssh username@72.61.226.16
```
*(Replace `username` with your VPS SSH user, typically `root`, `ubuntu`, or `debian`)*

---

## 🛠️ Managing the Scraper Process (PM2 / Node)

Node.js servers on VPS systems are typically managed using **PM2** (Process Manager 2) to ensure they run continuously in the background and auto-restart if the server reboots.

### Common Commands on the VPS:

1. **Check scraper status:**
   ```bash
   pm2 status
   # Or if running naked node:
   ps aux | grep node
   ```

2. **View live logs (highly useful for debugging runs):**
   ```bash
   pm2 logs
   ```

3. **Restart the scraper:**
   ```bash
   pm2 restart server
   # Or restart by process ID:
   pm2 restart 0
   ```

4. **Stop the scraper:**
   ```bash
   pm2 stop server
   ```

*Note: If you are not using PM2 and running it via `systemd` or standard Node, check the logs with `journalctl -u scraper -f` or check the active screen/tmux session.*

---

## 🔄 How to Upload & Update the Code

Since we optimized the scraper code (`scraper.js`) and added the new local runner script (`run_local.js`), you should update the files on your VPS:

### Option A: Via Git (Recommended if set up)
1. Commit the changes on your local machine:
   ```bash
   git add .
   git commit -m "Optimize scraper delays and parallelize domains"
   git push origin main
   ```
2. SSH into the VPS and pull:
   ```bash
   ssh username@72.61.226.16
   cd /path/to/leads_scraper
   git pull
   npm install
   pm2 restart server
   ```

### Option B: Via SCP (Secure Copy Protocol)
If you don't use Git, you can copy the files directly from your desktop to the VPS:
```bash
scp scraper.js username@72.61.226.16:/path/to/leads_scraper/
scp package.json username@72.61.226.16:/path/to/leads_scraper/
```
Then restart the node service on the VPS.

---

## 🔒 Session Verification & CAPTCHAs on VPS
Because a VPS has a different IP address than your home network, LinkedIn might periodically expire your session or request a CAPTCHA.

1. SSH into your VPS.
2. Run the diagnostics script to check the status:
   ```bash
   node diagnose.js
   ```
3. If it says **Security Challenge** or **Not Logged In**, run the session helper:
   ```bash
   node session_helper.js
   ```
   *Note: If the VPS is completely headless (no screen), Playwright will attempt to run. If it fails, you may need to copy the updated `.session/` folder from your local machine to the VPS to transfer your active login session.*
