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
| `js/ocr.js` | On-phone text recognition: protects printed words, reads subject / type from the header, the section numbers and the DATE field |
| `js/digits.js`, `js/digits.json` | Small handwritten-digit reader (trained on the public MNIST digit set) for the date written on the sheet |
| `vendor/tesseract/` | Tesseract.js 7 text-recognition engine and English data (Apache-2.0), bundled so it works offline |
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

1. **New test (scan pages).** The camera opens. Photograph page 1, tap **Next page**, photograph the back side or the next sheet, and so on. Tap **Done**. (Or **From photos** to pick pictures you already took.)
2. Every page is straightened, cleaned and saved together. This takes a few seconds per page. The very first time the app also loads its text-recognition files (about 15 MB, once, then it works offline).
3. The app **reads the printed header** and fills in the **subject** (EVS, English, Maths, Science, Social Studies, Hindi, Tamil, Computer, GK, …), the **type** (Test, Worksheet, Homework, Classwork), the lesson for the name, and the **test date written next to DATE:** on the sheet (handwritten too, like `17.11.26`). It says "Read from the sheet … Please check". Correct anything with the boxes at the top. If no date can be read, the **Test date** stays at today; a date you change by hand is never overwritten.
   **Page order**: when you scan several pages, the page with the school name / NAME / ROLL NO header becomes page 1, and the other pages follow the section numbers printed on them (I, II, III, IV …), whatever order you photographed them in. A page without a section heading stays right after the page you took before it. To sort again later use ⋮ → **Sort pages by section**.
4. **Home screen**: tests are grouped by subject. Filter by subject, type, and **From / To** test date. **Clear** removes the filters.
5. **What is removed automatically**: the app finds the printed words on the page (on the phone, offline) and keeps only the print, ruled lines, boxes and pictures. Removed: written answers (also True / False and dark pencil), ticks and crosses made by the child (in tick boxes and over the options of a question), circles (only the circle line goes, the printed letters inside it stay), scribbles, the teacher's red marks and scores.
6. If a page needs a touch-up, tap it (**Edit**):
   - **Auto clean** tab: **Keep only print** is the main switch. Turn it off to go back to the simpler colour and pencil cleaning.
   - **Eraser** tab: **Erase box** (keeps straight printed lines inside the box), **Erase**, **Restore** (paints back print that was removed by mistake), **Move**, **Undo**, **Hold: original**.
7. **Corners** on a page lets you fix the page edges if the automatic edges were wrong (for example on a white table). The page is cleaned again.
8. Use ◀ ▶ to reorder pages by hand and 🗑 to delete.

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

## 6. What to expect (honest limits)

- Tested on your 4 sample photos: headings, underlines, boxes, the word wall and pictures are kept; most answers, True/False, ticks, crosses in boxes and all red marks are removed.
- **Photos forwarded through WhatsApp are small and blurry.** The app reads print much better from the phone camera at full size, so scan with **New test** inside the app.
- Where a tick or circle is drawn **through** a printed letter (for example the letter right next to a circled word), part of that letter can be lost or a small piece of the circle can stay. Use **Restore** or **Erase**.
- Small handwriting that is the same size as the print and sits right next to printed words can be left, because the app would rather keep a little writing than delete print.
- The subject is read from the header words; if the header does not name the subject, type it once.
- The handwritten date is read digit by digit. Unclear digits can be misread, so check the date shown at the top (the year is taken as the latest year that is not in the future if it cannot be read).
- Automatic page edges work best on a darker, plain table. Use **Corners** otherwise.

## 7. Updating the app later

1. Replace the changed files in the GitHub repository (Add file → Upload files, same names) or drag the folder onto Netlify again.
2. In `sw.js` change `worksheet-cleaner-v4` to `-v5` (then `-v6`, …) so phones pick up the new version.
3. On the phone, close and reopen the app twice.

Your saved worksheets are kept on the phone through updates. They are deleted only if you remove the app or clear the browser's site data, so print or **Save / share PDF** anything important.

## 8. Testing on a computer (optional)

In a terminal inside `worksheet-app`: `python3 -m http.server 8000`, then open http://localhost:8000 in Chrome. Use **Photos** to load pictures.
