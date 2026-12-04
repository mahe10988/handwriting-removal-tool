# Worksheet Cleaner (phone app, PWA)

Scan your daughter's worksheets with the phone camera, remove her answers and the teacher's red marks, keep the printed layout exactly as it was, save the blank pages on the phone, and print them (one-sided, two-sided, or two-sided by hand).

Works on Android (Chrome) and iPhone (Safari) as a home-screen app. All photos and pages stay on the phone. Nothing is uploaded, no account and no API key are needed, and it works offline after the first visit.

---

## 1. What is in this folder

| File | What it does |
|---|---|
| `index.html` | The app's screens |
| `css/app.css` | Look and layout |
| `js/app.js` | Screens, camera, corner adjusting, eraser, saving |
| `js/worker.js` | The image cleaning (runs in the background on the phone) |
| `js/db.js` | Saves worksheets and pages on the phone (IndexedDB) |
| `print-module/` | Print options (copies, pages, two-sided, by-hand duplex, A4/Letter) and PDF export |
| `sw.js`, `manifest.webmanifest`, `icons/` | Make it installable and work offline |

There is no build step. The folder is the finished app: it only needs to be put on a website with **https** (the camera and "install app" only work over https).

---

## 2. Put it online (one time, free, about 10 minutes)

Pick **one** option.

### Option A: GitHub Pages (recommended, free, you already have GitHub)

1. Go to https://github.com/new
2. Repository name: `worksheet-cleaner`. Choose **Public** (free GitHub Pages needs a public repository; only the app code goes there, never your photos). Tick **Add a README file**. Click **Create repository**.
3. In the new repository click **Add file → Upload files**.
4. On your computer, open the `worksheet-app` folder, select **everything inside it** (`index.html`, `sw.js`, `manifest.webmanifest`, and the folders `css`, `js`, `icons`, `print-module`) and drag it into the upload box. Click **Commit changes**.
   Check that `index.html` is at the top level of the repository, not inside a `worksheet-app` folder.
5. Go to **Settings → Pages**. Under **Build and deployment**, Source: **Deploy from a branch**, Branch: **main**, folder **/ (root)**. Click **Save**.
6. Wait 1–2 minutes and refresh the page. It shows your address, for example
   `https://mahe10988.github.io/worksheet-cleaner/`

### Option B: Netlify Drop (no GitHub needed)

1. Go to https://app.netlify.com/drop and sign up free (email or Google).
2. Drag the whole `worksheet-app` folder onto the page.
3. You get an address like `https://something-random.netlify.app`. You can rename it in **Site configuration → Change site name**.

---

## 3. Install it on the phone

Open your app address on the phone.

**Android (Chrome)**
1. Open the address in **Chrome**.
2. Tap the **⋮** menu → **Add to Home screen** (or **Install app**) → **Install**.
3. Open **Worksheets** from the home screen. Allow the camera when asked.

**iPhone / iPad (Safari)**
1. Open the address in **Safari** (not Chrome, on iPhone only Safari can install).
2. Tap the **Share** button (square with arrow) → **Add to Home Screen** → **Add**.
3. Open **Worksheets** from the home screen.

---

## 4. Using it

1. **New worksheet.** Give it a name, type (Test / Homework / Classwork) and subject.
2. **Camera** (or **Photos** to pick several pictures at once). Put the sheet on a darker table, good light, no shadow, phone straight above.
3. **Adjust corners.** Drag the four blue circles onto the paper corners (the magnifier helps). **Rotate** if the photo is sideways. Keep **A4 shape** ticked for normal worksheets. Tap **Next**.
4. **Auto clean** tab. Removed automatically:
   - **Answers on lines**: handwriting written on fill-in-the-blank lines (`______`). The line itself is kept.
   - **Red ink**: teacher's ticks, crosses, marks, scores.
   - **Pencil**: light grey pencil anywhere.
   - **Blue pen** (and **Green ink** if you switch it on).
   Use **Pencil removal** if pencil is left (move right) or printed text breaks up (move left). **Print darkness** makes the print bolder.
5. **Eraser** tab for what is left (ticks over printed words, circled options, answers in boxes, black pen):
   - **Erase box**: drag a rectangle over an answer. Everything inside is wiped **except straight printed lines and box borders**, so the blank line stays. This is the fastest tool.
   - **Erase**: paint over small marks with your finger.
   - **Restore**: paint to bring back print that was removed by mistake.
   - **Move**, or two fingers: move and zoom (also the − / + buttons). **Undo** steps back. Hold **Hold: original** to compare with the photo.
6. **Save.** Add the back side next, so pages print front, back, front, back.
7. Use ◀ ▶ to reorder pages, **Edit** to touch up again later, 🗑 to delete.

## 5. Printing and saving

Tap **Print / PDF** on a worksheet:
- **Pages**: all or a range like `1-3, 5`. **Copies**: built into the document (leave the phone's own Copies at 1).
- **Sides**:
  - **Two-sided**: your printer flips the paper. On the phone's print screen turn on *Two-sided* (Android) or *Double-sided* (iPhone, under Options) and pick *Long edge*.
  - **Two-sided by hand**: for printers that cannot flip. It prints all fronts, tells you how to put the stack back, then prints the backs.
  - **One-sided**.
- **Start each copy on a new sheet** adds a blank back when the page count is odd.
- **Paper** A4 or Letter, small margin, black & white.
- **Print** opens the phone's print screen (Android: pick your printer via Default Print Service / Mopria or the printer's app; iPhone: AirPrint).
- **Save / share PDF** makes a PDF in the same order and opens the share sheet: **Save to Files**, Google Drive, WhatsApp, email, or Print from there. (Also in the worksheet's ⋮ menu.)

A web app cannot switch the printer's two-sided mode or tray by itself. That is always one tap on the phone's print screen.

---

## 6. What to expect (honest limits of version 1)

- **Fill-in-the-blank answers, red ink, blue pen and light pencil** are removed automatically. On your two samples most answers on lines and all red marks went away without damaging the print.
- **Dark pencil that is as dark as the print** (ticks over printed words, circled options, answers not on a line) cannot be told apart from print by the app, so it stays until you use **Erase box** or **Erase**. On your samples that took about one box per remaining answer.
- An **underlined printed word** (like "box", "language") is protected on purpose, so an answer written on a very short line next to it may need one Erase box.
- **Automatic corner finding** works best on a darker table. On a white or cluttered table drag the corners yourself.
- Higher photo resolution gives cleaner results. Use the camera directly instead of photos forwarded through WhatsApp (WhatsApp shrinks them).

---

## 7. Updating the app later

1. Replace the changed files in the GitHub repository (Add file → Upload files, same names) or drag the folder onto Netlify again.
2. In `sw.js` change `worksheet-cleaner-v1` to `-v2` (then `-v3`, …) so phones pick up the new version.
3. On the phone, close and reopen the app twice.

Your saved worksheets are kept on the phone through updates. They are deleted only if you remove the app or clear the browser's site data, so print or **Save / share PDF** anything important.

## 8. Testing on a computer (optional)

In a terminal inside `worksheet-app`: `python3 -m http.server 8000`, then open http://localhost:8000 in Chrome. Use **Photos** to load pictures.
