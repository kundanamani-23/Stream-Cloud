const fs = require('fs');
const path = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Apollo';
try {
  const stats = fs.statSync(path);
  console.log('Path exists, is directory:', stats.isDirectory());
  if (stats.isDirectory()) {
    console.log('Contents:', fs.readdirSync(path));
  }
} catch (e) {
  // Check if it's a file with an extension
  const path2 = path + '.lnk';
  try {
    const s2 = fs.statSync(path2);
    console.log('Found shortcut:', path2);
  } catch (e2) {
    console.log('Path not found:', path);
  }
}
