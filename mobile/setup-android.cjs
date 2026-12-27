const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT_DIR, 'android');
const APP_DIR = path.join(ANDROID_DIR, 'app');
const BUILD_GRADLE = path.join(APP_DIR, 'build.gradle');
const MANIFEST_PATH = path.join(APP_DIR, 'src', 'main', 'AndroidManifest.xml');
const RES_DIR = path.join(APP_DIR, 'src', 'main', 'res');
const STRINGS_XML = path.join(RES_DIR, 'values', 'strings.xml');
const STYLES_XML = path.join(RES_DIR, 'values', 'styles.xml');
const DESKTOP_PKG = path.join(ROOT_DIR, 'desktop', 'package.json');

function readAppVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(DESKTOP_PKG, 'utf-8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // Fallback below
  }
  return '1.6.1';
}

function versionToCode(version) {
  const clean = String(version || '1.0.0').split('-')[0];
  const [maj = 1, min = 0, pat = 0] = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return Math.max(1, maj * 10000 + min * 100 + pat);
}

function patchBuildGradle(version) {
  if (!fs.existsSync(BUILD_GRADLE)) {
    throw new Error(`Missing ${BUILD_GRADLE}. Run "npx cap add android" first.`);
  }
  let content = fs.readFileSync(BUILD_GRADLE, 'utf-8');
  const code = versionToCode(version);
  content = content.replace(/versionCode\s+\d+/, `versionCode ${code}`);
  content = content.replace(/versionName\s+"[^"]*"/, `versionName "${version}"`);
  fs.writeFileSync(BUILD_GRADLE, content, 'utf-8');
  console.log(`[android-setup] build.gradle updated: versionName=${version}, versionCode=${code}`);
}

function patchManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) return;
  let xml = fs.readFileSync(MANIFEST_PATH, 'utf-8');

  const permissions = [
    'android.permission.INTERNET',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.VIBRATE',
    'android.permission.WAKE_LOCK',
    'android.permission.SCHEDULE_EXACT_ALARM',
  ];

  const missing = permissions.filter((perm) => !xml.includes(perm));
  if (missing.length > 0) {
    const block = missing
      .map((perm) => `    <uses-permission android:name="${perm}" />`)
      .join('\n');
    xml = xml.replace(/<application\b/, `${block}\n\n    <application`);
    fs.writeFileSync(MANIFEST_PATH, xml, 'utf-8');
    console.log(`[android-setup] Added permissions: ${missing.join(', ')}`);
  }
}

function patchStringsXml() {
  if (!fs.existsSync(STRINGS_XML)) return;
  let xml = fs.readFileSync(STRINGS_XML, 'utf-8');
  xml = xml.replace(
    /<string name="app_name">[^<]*<\/string>/,
    '<string name="app_name">Хронометр Адена</string>',
  );
  xml = xml.replace(
    /<string name="title_activity_main">[^<]*<\/string>/,
    '<string name="title_activity_main">Хронометр Адена</string>',
  );
  fs.writeFileSync(STRINGS_XML, xml, 'utf-8');
  console.log('[android-setup] strings.xml app_name updated.');
}

function patchStylesXml() {
  if (!fs.existsSync(STYLES_XML)) return;
  let xml = fs.readFileSync(STYLES_XML, 'utf-8');
  if (!xml.includes('android:statusBarColor')) {
    xml = xml.replace(
      /<style name="AppTheme\.NoActionBar"[^>]*>/,
      `$&\n        <item name="android:statusBarColor">#0C0F14</item>\n        <item name="android:navigationBarColor">#0C0F14</item>`,
    );
    fs.writeFileSync(STYLES_XML, xml, 'utf-8');
  }
}

function patchLauncherIcons() {
  const icon512 = path.join(ROOT_DIR, 'public', 'pwa-512x512.png');
  const icon192 = path.join(ROOT_DIR, 'public', 'pwa-192x192.png');
  const maskable512 = path.join(ROOT_DIR, 'public', 'pwa-maskable-512x512.png');
  const srcIcon = fs.existsSync(icon512) ? icon512 : icon192;
  const srcForeground = fs.existsSync(maskable512) ? maskable512 : srcIcon;

  if (!srcIcon || !fs.existsSync(srcIcon)) {
    console.warn('[android-setup] No app icon found in public/. Keeping default Capacitor icons.');
    return;
  }

  const mipmapDirs = [
    'mipmap-mdpi',
    'mipmap-hdpi',
    'mipmap-xhdpi',
    'mipmap-xxhdpi',
    'mipmap-xxxhdpi',
  ];

  for (const dirName of mipmapDirs) {
    const targetDir = path.join(RES_DIR, dirName);
    if (!fs.existsSync(targetDir)) continue;
    fs.copyFileSync(srcIcon, path.join(targetDir, 'ic_launcher.png'));
    fs.copyFileSync(srcIcon, path.join(targetDir, 'ic_launcher_round.png'));
    if (fs.existsSync(path.join(targetDir, 'ic_launcher_foreground.png'))) {
      fs.copyFileSync(srcForeground, path.join(targetDir, 'ic_launcher_foreground.png'));
    }
  }

  // Update adaptive icon background color to match app dark obsidian canvas
  const bgValues = path.join(RES_DIR, 'values', 'ic_launcher_background.xml');
  if (fs.existsSync(bgValues)) {
    fs.writeFileSync(
      bgValues,
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0C0F14</color>\n</resources>\n`,
      'utf-8',
    );
  }
  console.log('[android-setup] Launcher icons updated from public/pwa-*.png.');
}

function main() {
  if (!fs.existsSync(ANDROID_DIR)) {
    console.error('[android-setup] android/ directory not found. Run "npx cap add android" first.');
    process.exit(1);
  }
  const version = readAppVersion();
  patchBuildGradle(version);
  patchManifest();
  patchStringsXml();
  patchStylesXml();
  patchLauncherIcons();
}

main();
