// Renders 3 font options for the info block; each = 2-page PDF (picture side + greeting side).
const { chromium } = require('playwright');
const base = `.help h2,.help .note{font-style:normal}`;
const OPTIONS = {
  'A-script-serif': base + `
    .help h2{font-weight:500}.services,.phone,.web,.email em,.help .sub,.help .note,.email{font-weight:500}`,
  'B-serif-sans': base + `
    .slogan{font-family:'Montserrat',sans-serif;font-size:13px;font-weight:500;letter-spacing:.32em;text-transform:uppercase;margin:6px 0 20px}
    .amp{font-family:'Cormorant Garamond',serif;font-size:24px;line-height:1.1}
    .services{font-family:'Montserrat',sans-serif;font-size:12.5px;font-weight:500;letter-spacing:.05em;line-height:2.1}
    .email em{font-family:'Montserrat',sans-serif;font-size:11px;font-weight:500;letter-spacing:.2em}
    .help h2,.phone,.web,.help .sub,.help .note,.email{font-weight:500}`,
  'C-one-serif': `
    .slogan{font-family:'Cormorant Garamond',serif;font-style:italic;font-weight:400;font-size:27px;margin:4px 0 16px}
    .help h2{font-style:italic;font-weight:400}
    .amp{font-family:'Cormorant Garamond',serif;font-style:italic;font-size:24px;line-height:1.1}
    .help .note{font-style:normal}
    .services,.phone,.web,.help .sub,.help .note,.email,.email em{font-weight:500}`,
};
(async () => {
  const dir = __dirname;
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: 2 });
  for (const [name, css] of Object.entries(OPTIONS)) {
    await p.goto('file://' + dir + '/front.html');
    await p.addStyleTag({ content: css });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: `${dir}/options/${name}.png` });
    await p.pdf({ path: `${dir}/options/${name}-greeting.pdf`, width: '1400px', height: '800px', printBackground: true, pageRanges: '1' });
  }
  await b.close();
})();
