// Makes test/.fake-cam.y4m: a fake camera feed showing the QR for TDCS-0001 (needs ffmpeg).
const QR = require('qrcode');
const { execFileSync } = require('child_process');
const path = require('path');
const png = path.join(__dirname, '.qr.png');
QR.toFile(png, 'TDCS-0001', { width: 400, margin: 4 }).then(() => {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-loop', '1', '-i', png, '-vf',
    'pad=640:480:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p', '-t', '3', '-r', '10', path.join(__dirname, '.fake-cam.y4m')]);
  console.log('Fake camera feed written');
});
