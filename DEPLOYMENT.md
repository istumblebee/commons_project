# GitHub Pages Deployment Guide

## Quick Setup (2 minutes)

### Step 1: Merge to Main Branch

Your simulation is currently on branch `claude/dining-hall-flow-sim-ggLy0`. You need to merge it to your main branch:

```bash
# Switch to main (or master)
git checkout main   # or: git checkout master

# Merge your simulation branch
git merge claude/dining-hall-flow-sim-ggLy0

# Push to GitHub
git push origin main
```

### Step 2: Enable GitHub Pages

1. Go to your GitHub repository: `https://github.com/istumblebee/commons_project`
2. Click **Settings** (top right)
3. Click **Pages** (left sidebar)
4. Under "Source":
   - Select **GitHub Actions** (recommended)
   - OR select **Deploy from a branch** → choose `main` → `/ (root)`
5. Click **Save**

### Step 3: Wait for Deployment

- If using GitHub Actions: Check the "Actions" tab for deployment progress (2-3 minutes)
- If using branch deployment: It will deploy automatically in 2-3 minutes

### Step 4: Access Your Live Simulation! 🎉

Your simulation will be available at:

```
https://istumblebee.github.io/commons_project/
```

The root `index.html` will automatically redirect to `web/index.html`.

---

## Alternative: Deploy from Current Branch (Quick Test)

If you want to deploy from `claude/dining-hall-flow-sim-ggLy0` without merging:

1. Go to **Settings** → **Pages**
2. Under "Source", select **Deploy from a branch**
3. Choose branch: `claude/dining-hall-flow-sim-ggLy0`
4. Choose folder: `/ (root)`
5. Click **Save**

---

## Troubleshooting

### "404 Not Found"
- Wait 2-3 minutes after enabling Pages
- Check that the branch has been pushed to GitHub
- Verify the `web/` folder exists in your repository

### "Actions failed"
- Make sure GitHub Actions are enabled in Settings → Actions
- Check the Actions tab for error details

### Custom Domain
- Go to Settings → Pages → Custom domain
- Enter your domain (e.g., `dining-hall.example.com`)
- Add DNS records as instructed

---

## Sharing Your Simulation

Once deployed, share this URL:

```
https://istumblebee.github.io/commons_project/
```

Recipients can:
- ✅ View the simulation immediately in any browser
- ✅ Adjust arrival rates and simulation speed
- ✅ Watch students flow through your dining hall in real-time
- ✅ No installation or setup required!

---

## Local Development

To test locally before deploying:

```bash
cd web
python3 -m http.server 8000
# Visit: http://localhost:8000
```

Or simply open `web/index.html` directly in your browser.
