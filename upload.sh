#!/bin/bash
echo "🚀 Initializing and Pushing to GitHub..."

# Initialize if not already
if [ ! -d ".git" ]; then
    git init
fi

# Add changes
git add .

# Commit
git commit -m "Upload Moonlight & Apollo Cloud Streaming Portal"

# Set branch to main
git branch -M main

# Manage remote
git remote remove origin 2>/dev/null
git remote add origin https://github.com/2420030211-hub/Stream-Cloud.git

# Push
echo "⬆️ Pushing to main branch..."
git push -u origin main

echo "✅ Done!"
read -p "Press enter to close"
