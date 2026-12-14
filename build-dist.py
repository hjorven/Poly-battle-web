#!/usr/bin/env python3
"""
Build script for Poly Battle.
Copies only necessary public website files to dist/ for Cloudflare Workers deployment.
Includes: index.html, datenschutz.html, privacy.html, sw.js, manifest, css, js, icons, vendor
Excludes: node_modules, package.json, package-lock.json, git metadata, test files
"""

import os
import shutil
import re

SOURCE_DIR = "."
DIST_DIR = "dist"

# Files/dirs to exclude from copy
EXCLUDE = {
    ".git", ".gitignore", "build-dist.py", "package.json", "package-lock.json",
    "pnpm-lock.yaml", "README.md", "README.de.md", "CONTRIBUTING.md", "CONTRIBUTING.de.md",
    "tests", "test", ".github", "scripts", "docs",
}
# "supabase" must not be listed here: should_exclude() only compares base names,
# so it would also drop vendor/supabase/ and break online play. The root
# supabase/ folder (migrations) is never copied anyway, because main() only
# copies ROOT_FILES and the css, js, icons and vendor folders.

# Files to always include at root level
ROOT_FILES = {"index.html", "datenschutz.html", "privacy.html", "sw.js", "manifest.webmanifest", "_headers"}

# URLs to adjust for custom domain
URL_BASE_REPLACEMENTS = [
    # Fix base paths for Cloudflare Workers deployment
    (r'(<base href=")[^"]*"', r'\1/'),  # base tag if present
]

def should_exclude(name):
    """Check if a file/directory should be excluded."""
    basename = os.path.basename(name)
    if basename in EXCLUDE:
        return True
    return False

def fix_urls_in_html(content):
    """Fix URLs in HTML files for Cloudflare Workers deployment."""
    for pattern, replacement in URL_BASE_REPLACEMENTS:
        content = re.sub(pattern, replacement, content)
    return content

def main():
    # Clean dist directory
    if os.path.exists(DIST_DIR):
        shutil.rmtree(DIST_DIR)
    os.makedirs(DIST_DIR, exist_ok=True)
    
    # Copy root files (index.html, datenschutz.html, sw.js, manifest)
    for f in os.listdir(SOURCE_DIR):
        if f in ROOT_FILES and os.path.isfile(os.path.join(SOURCE_DIR, f)):
            if should_exclude(f):
                continue
            shutil.copy2(os.path.join(SOURCE_DIR, f), os.path.join(DIST_DIR, f))
            print(f"Copied {f}")
    
    # Copy CSS directory
    src_css = os.path.join(SOURCE_DIR, "css")
    if os.path.isdir(src_css):
        dst_css = os.path.join(DIST_DIR, "css")
        os.makedirs(dst_css, exist_ok=True)
        for f in os.listdir(src_css):
            if should_exclude(f):
                continue
            src_f = os.path.join(src_css, f)
            dst_f = os.path.join(dst_css, f)
            if os.path.isfile(src_f):
                shutil.copy2(src_f, dst_f)
                print(f"Copied css: {f}")
    
    # Copy JS directory
    src_js = os.path.join(SOURCE_DIR, "js")
    if os.path.isdir(src_js):
        dst_js = os.path.join(DIST_DIR, "js")
        os.makedirs(dst_js, exist_ok=True)
        for f in os.listdir(src_js):
            if should_exclude(f):
                continue
            src_f = os.path.join(src_js, f)
            dst_f = os.path.join(dst_js, f)
            if os.path.isfile(src_f):
                shutil.copy2(src_f, dst_f)
                print(f"Copied js: {f}")
    
    # Copy icons directory
    src_icons = os.path.join(SOURCE_DIR, "icons")
    if os.path.isdir(src_icons):
        dst_icons = os.path.join(DIST_DIR, "icons")
        os.makedirs(dst_icons, exist_ok=True)
        for f in os.listdir(src_icons):
            if should_exclude(f):
                continue
            src_f = os.path.join(src_icons, f)
            dst_f = os.path.join(dst_icons, f)
            if os.path.isfile(src_f):
                shutil.copy2(src_f, dst_f)
                print(f"Copied icons: {f}")
    
    # Copy vendor directory
    src_vendor = os.path.join(SOURCE_DIR, "vendor")
    if os.path.isdir(src_vendor):
        dst_vendor = os.path.join(DIST_DIR, "vendor")
        os.makedirs(dst_vendor, exist_ok=True)
        for f in os.listdir(src_vendor):
            if should_exclude(f):
                continue
            src_f = os.path.join(src_vendor, f)
            dst_f = os.path.join(dst_vendor, f)
            if os.path.isdir(src_f):
                shutil.copytree(src_f, dst_f, symlinks=True)
                print(f"Copied vendor")
            elif os.path.isfile(src_f):
                shutil.copy2(src_f, os.path.join(dst_vendor, f))
                print(f"Copied vendor file: {f}")
    
    # Copy index.html and fix URLs, then also copy to datenschutz.html if needed
    src_index = os.path.join(DIST_DIR, "index.html")
    if os.path.exists(src_index):
        with open(src_index, "r", encoding="utf-8") as f:
            content = f.read()
        content = fix_urls_in_html(content)
        with open(os.path.join(DIST_DIR, "index.html"), "w", encoding="utf-8") as f:
            f.write(content)
        print("Fixed index.html URLs")
    
    # Create a minimal .nojekyll file
    with open(os.path.join(DIST_DIR, ".nojekyll"), "w") as f:
        f.write("")
    print("Created .nojekyll")
    
    print(f"\nBuild complete! Output in {DIST_DIR}/")

if __name__ == "__main__":
    main()