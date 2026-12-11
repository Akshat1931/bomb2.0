/**
 * Universal Drag-and-Drop & Clipboard Helper for KTANE Solver
 * Supports local image/video files, Discord CDN URLs (via CORS proxy),
 * cross-tab image drops, and automatic background drop routing.
 */

(function () {
  'use strict';

  function extractImageUrl(textOrHtml) {
    if (!textOrHtml || typeof textOrHtml !== 'string') return null;
    const str = textOrHtml.trim();

    // Check for <img> tag src
    const imgMatch = str.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (imgMatch && imgMatch[1]) return imgMatch[1];

    // Check for standard URL
    const urlMatch = str.match(/https?:\/\/[^\s<>"')]+/i);
    if (urlMatch) {
      const u = urlMatch[0];
      if (
        /\.(png|jpe?g|webp|gif|bmp|svg|mp4|webm|mov)(\?.*)?$/i.test(u) ||
        u.includes('discordapp.') ||
        u.includes('discord.com') ||
        u.includes('imgur.com')
      ) {
        return u;
      }
    }
    return null;
  }

  function scheduleRevoke(blobUrl) {
    if (blobUrl && blobUrl.startsWith('blob:')) {
      setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch {} }, 2500);
    }
  }

  function fetchImageBlob(url, onSuccess, onError) {
    const isDiscord =
      url.includes('discordapp.com') ||
      url.includes('discordapp.net') ||
      url.includes('discord.com');

    const proxyUrl = isDiscord
      ? '/api/imgproxy?url=' + encodeURIComponent(url)
      : url;

    fetch(proxyUrl)
      .then((res) => {
        if (!res.ok) throw new Error('Fetch status ' + res.status);
        return res.blob();
      })
      .then((blob) => {
        if (blob.type && !blob.type.startsWith('image/') && !blob.type.startsWith('video/')) {
          throw new Error('Not a supported game image or GIF/video.');
        }
        const ext = (blob.type || '').includes('gif') ? 'gif' : 'png';
        const file = new File([blob], `dropped_media.${ext}`, {
          type: blob.type || 'image/png',
        });
        const img = new Image();
        const blobUrl = URL.createObjectURL(blob);
        img.onload = () => { onSuccess(file, img); scheduleRevoke(blobUrl); };
        img.onerror = () => { onSuccess(file, null); scheduleRevoke(blobUrl); };
        img.src = blobUrl;
      })
      .catch((err) => {
        // If proxy failed on Discord, try direct fetch
        if (isDiscord) {
          fetch(url)
            .then((r) => {
              if (!r.ok) throw new Error();
              return r.blob();
            })
            .then((b) => {
              const file = new File([b], 'dropped_image.png', {
                type: b.type || 'image/png',
              });
              const img = new Image();
              const bUrl = URL.createObjectURL(b);
              img.onload = () => { onSuccess(file, img); scheduleRevoke(bUrl); };
              img.onerror = () => { onSuccess(file, null); scheduleRevoke(bUrl); };
              img.src = bUrl;
            })
            .catch(() => fallbackDirectImage(url, onSuccess, onError));
        } else {
          fallbackDirectImage(url, onSuccess, onError);
        }
      });
  }

  function fallbackDirectImage(src, onSuccess, onError) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      // Convert to blob via canvas if possible
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => {
          const file = blob
            ? new File([blob], 'image.png', { type: blob.type || 'image/png' })
            : null;
          onSuccess(file, img);
        });
      } catch (e) {
        onSuccess(null, img);
      }
    };
    img.onerror = () => {
      const img2 = new Image();
      img2.onload = () => onSuccess(null, img2);
      img2.onerror = (e) => {
        if (onError) onError(e);
      };
      img2.src = src;
    };
    img.src = src;
  }

  // DataTransfers a module has already taken (its own paste / drop handler called handleDataTransfer):
  // the page-wide paste fallback below leaves those alone, so a picture is never read twice
  const claimed = new WeakSet();

  function isSupportedFile(file) {
    if (!file) return false;
    return (
      file.type.startsWith('image/') ||
      file.type.startsWith('video/') ||
      /\.(png|jpe?g|webp|gif|bmp|svg|mp4|webm|mov)$/i.test(file.name)
    );
  }

  function isStaticImageFile(file) {
    if (!file) return false;
    return file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|svg)$/i.test(file.name);
  }

  function loadFileAsEntry(file) {
    return new Promise((resolve) => {
      if (!file) return resolve(null);
      if (isStaticImageFile(file)) {
        const blobUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          resolve({ file, img });
          scheduleRevoke(blobUrl);
        };
        img.onerror = () => {
          URL.revokeObjectURL(blobUrl);
          resolve(null);
        };
        img.src = blobUrl;
      } else {
        resolve({ file, img: null });
      }
    });
  }

  async function handleDataTransferAll(dataTransfer, callback) {
    if (!dataTransfer || typeof callback !== 'function') return;
    claimed.add(dataTransfer);

    const files = dataTransfer.files;
    if (files && files.length > 0) {
      const matched = [...files].filter(isSupportedFile);
      const picked = (matched.length ? matched : [files[0]]).slice(0, 6);
      const entries = (await Promise.all(picked.map(loadFileAsEntry))).filter(Boolean);
      if (entries.length) {
        callback(entries);
        return;
      }
    }

    const items = dataTransfer.items;
    if (items && items.length > 0) {
      const itemFiles = [];
      for (const item of items) {
        if (item.type && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) itemFiles.push(f);
        }
        if (itemFiles.length >= 6) break;
      }
      if (itemFiles.length) {
        const entries = (await Promise.all(itemFiles.map(loadFileAsEntry))).filter(Boolean);
        if (entries.length) {
          callback(entries);
          return;
        }
      }
    }

    const uriList = dataTransfer.getData('text/uri-list');
    const textPlain = dataTransfer.getData('text/plain');
    const textHtml = dataTransfer.getData('text/html');
    const url = extractImageUrl(uriList) || extractImageUrl(textPlain) || extractImageUrl(textHtml);
    if (url) {
      fetchImageBlob(
        url,
        (file, img) => callback([{ file, img }]),
        (err) => {
          console.warn('Could not load dropped URL:', err);
          window.BombUI?.toast('Could not load dropped image link — try pasting the image directly (Ctrl+V).', 'err');
        }
      );
    } else if (dataTransfer.files && dataTransfer.files.length > 0) {
      window.BombUI?.toast('Unsupported file type. Drop a PNG, JPG, GIF, or video screenshot of a supported game module.', 'err');
    }
  }

  function handleDataTransfer(dataTransfer, callback) {
    if (!dataTransfer) return;
    claimed.add(dataTransfer);

    // 1. Check dataTransfer.files
    const files = dataTransfer.files;
    if (files && files.length > 0) {
      // Find image or video file
      const f =
        [...files].find(
          (file) =>
            file.type.startsWith('image/') ||
            file.type.startsWith('video/') ||
            /\.(png|jpe?g|webp|gif|bmp|svg|mp4|webm|mov)$/i.test(file.name)
        ) || files[0];

      if (f) {
        if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|svg)$/i.test(f.name)) {
          const blobUrl = URL.createObjectURL(f);
          const img = new Image();
          img.onload = () => { callback(f, img); scheduleRevoke(blobUrl); };
          img.onerror = () => {
            URL.revokeObjectURL(blobUrl);
            tryUrlFallback();
          };
          img.src = blobUrl;
          return;
        } else {
          // Video / GIF or other media (e.g. for Morse code)
          callback(f, null);
          return;
        }
      }
    }

    // 2. Check dataTransfer.items
    const items = dataTransfer.items;
    if (items) {
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            const bUrl = URL.createObjectURL(f);
            const img = new Image();
            img.onload = () => { callback(f, img); scheduleRevoke(bUrl); };
            img.onerror = () => { URL.revokeObjectURL(bUrl); };
            img.src = bUrl;
            return;
          }
        }
      }
    }

    tryUrlFallback();

    // 3. Fallback: extract URL from text/uri-list, text/plain, or text/html
    function tryUrlFallback() {
      const uriList = dataTransfer.getData('text/uri-list');
      const textPlain = dataTransfer.getData('text/plain');
      const textHtml = dataTransfer.getData('text/html');

      const url =
        extractImageUrl(uriList) ||
        extractImageUrl(textPlain) ||
        extractImageUrl(textHtml);

      if (url) {
        fetchImageBlob(
          url,
          (file, img) => callback(file, img),
          (err) => {
            console.warn('Could not load dropped URL:', err);
            window.BombUI?.toast('Could not load dropped image link — try pasting the image directly (Ctrl+V).', 'err');
          }
        );
      } else if (dataTransfer.files && dataTransfer.files.length > 0) {
        window.BombUI?.toast('Unsupported file type. Drop a PNG, JPG, GIF, or video screenshot of a supported game module.', 'err');
      }
    }
  }

  function feedFileToInput(fileInputEl, file) {
    if (!fileInputEl || !file) return false;
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInputEl.files = dt.files;
      fileInputEl.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (e) {
      console.warn('feedFileToInput error:', e);
      return false;
    }
  }

  function feedFilesSequentially(fileInputEl, entries) {
    if (!fileInputEl || !entries || !entries.length) return;
    const files = entries.map((x) => x.file || x).filter(Boolean);
    files.forEach((file, idx) => {
      if (idx === 0) feedFileToInput(fileInputEl, file);
      else setTimeout(() => feedFileToInput(fileInputEl, file), idx * 65);
    });
  }

  function getActiveSection() {
    const active = document.querySelector('.page-section.active');
    return active ? active.id : null;
  }

  function clearHoverHighlight() {
    document.querySelectorAll('.page-section.dd-hover').forEach((el) => el.classList.remove('dd-hover'));
  }

  function routeDropToActiveModule(dataTransfer, targetEl) {
    clearHoverHighlight();
    if (!dataTransfer || claimed.has(dataTransfer)) return;

    const onBombDropTarget = Boolean(targetEl?.closest?.('#tbScanBtn, #wsEmptyState, #wsDock'));
    const droppedSecEl = targetEl?.closest?.('.page-section');
    const targetSec = droppedSecEl?.id || getActiveSection();

    handleDataTransferAll(dataTransfer, (entries) => {
      if (!entries || !entries.length) return;
      const firstImg = entries[0]?.img;
      // Bomb auto-detect runs ONLY when dropped on blank area (outside any module section) or dedicated bomb drop targets
      if (
        firstImg &&
        window.BombScanner &&
        (onBombDropTarget ||
          (!droppedSecEl &&
            entries.length === 1 &&
            typeof window.BombScanner.looksLikeBombOverview === 'function' &&
            window.BombScanner.looksLikeBombOverview(firstImg)))
      ) {
        window.BombScanner.quickAutoOpenBomb(firstImg);
        return;
      }

      if (targetSec && window.BombWorkspace?.focusSection) {
        window.BombWorkspace.focusSection(targetSec);
      }
      deliverBatchToSection(targetSec, entries);
    });
  }

  // An image link pasted on the page background: fetch it and hand it to the open module
  function routeUrlToActiveModule(url) {
    const secId = getActiveSection();
    fetchImageBlob(
      url,
      (file, img) => deliverToSection(secId, file, img),
      (err) => {
        console.warn('Could not load pasted URL:', err);
        window.BombUI?.toast('Could not load pasted image URL.', 'err');
      }
    );
  }

  function deliverBatchToSection(secId, entries) {
    if (!secId || !entries || !entries.length) return;
    const baseSecId = String(secId).replace(/__\d+$/, '');

    if (baseSecId === 'solverSection') {
      const multiView = document.getElementById('multiMazeView');
      if (multiView && multiView.style.display !== 'none') {
        if (typeof window.multiMazeProcessDroppedImages === 'function') {
          window.multiMazeProcessDroppedImages(entries);
          return;
        }
      } else if (typeof window.handleSingleMazeImages === 'function') {
        const fallbackSlot = window.pasteTargetSlot === 2 ? 2 : 1;
        window.handleSingleMazeImages(entries, fallbackSlot);
        return;
      }
    }

    if (baseSecId === 'chessSection' && typeof window.chessProcessFilesAuto === 'function') {
      window.chessProcessFilesAuto(entries.map((e) => e.file).filter(Boolean));
      return;
    }

    if (baseSecId === 'logicSection' && typeof window.readLogicPictureForStage === 'function') {
      entries.forEach((entry, idx) => {
        const run = () => window.readLogicPictureForStage(entry.file, entry.img, (window.getLogicNextStage?.() || 1));
        if (idx === 0) run();
        else setTimeout(run, idx * 75);
      });
      return;
    }

    // Explicit manual target modules always use single-item delivery
    if (baseSecId === 'symbolsSection') {
      deliverToSection(baseSecId, entries[0].file, entries[0].img);
      return;
    }

    // Paired/multi-input modules can process all dropped images cleanly in sequence
    const multiInputMap = {
      wiresSection: 'wireFileInput',
      complexWiresSection: 'cwDiagramFileInput',
      knobsSection: 'knobsManualFile',
      circuitSection: 'cktFileInput',
      astrologySection: 'astrologyFileInput',
      batteriesSection: 'batteriesFileInput',
      wireplaceSection: 'wireplaceFileInput',
      laundrySection: 'laundryFileInput',
      blackjackSection: 'blackjackFileInput',
      simonsSection: 'simonsFileInput'
    };
    if (multiInputMap[baseSecId]) {
      const input = document.getElementById(multiInputMap[baseSecId]);
      if (input) {
        feedFilesSequentially(input, entries);
        return;
      }
    }

    deliverToSection(baseSecId, entries[0].file, entries[0].img);
  }

  function deliverToSection(secId, file, img) {
    if (!secId) return;
    const baseSecId = String(secId).replace(/__\d+$/, '');
    {
      if (!file && !img) return;

      switch (baseSecId) {
        case 'solverSection': {
          // Check if multi-maze is open
          const multiView = document.getElementById('multiMazeView');
          if (multiView && multiView.style.display !== 'none') {
            // Multi-maze active
            if (img && typeof window.multiMazeProcessDroppedImage === 'function') {
              window.multiMazeProcessDroppedImage(img);
            } else {
              const input = document.getElementById('multiMazeFileInput');
              if (file && input) feedFileToInput(input, file);
            }
          } else {
            // Single maze active
            const slot = window.pasteTargetSlot === 2 ? 2 : 1;
            const input = document.getElementById('file' + slot);
            if (file && input) feedFileToInput(input, file);
          }
          break;
        }
        case 'wiresSection': {
          const input = document.getElementById('wireFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'whosSection': {
          const input = document.getElementById('whosFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'vennSection': {
          const input = document.getElementById('vennFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'complexWiresSection': {
          const input = document.getElementById('cwDiagramFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'buttonSection': {
          const input = document.getElementById('buttonFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'morseSection': {
          const input = document.getElementById('morseFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'nqueenSection': {
          const input = document.getElementById('nqFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'chessSection': {
          const slot = window.chessState?.activePasteSlot || 1;
          const input = document.getElementById('chessFileInput' + slot);
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'minesweeperSection': {
          const input = document.getElementById('msFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'symbolsSection': {
          const target = window.symbolsModuleState?.activeTarget || 'mod';
          let input = null;
          if (target === 'mod') {
            input = document.getElementById('symModInput');
          } else if (target.startsWith('ref')) {
            const idx = target.replace('ref', '');
            input = document.getElementById('symRefInput-' + idx);
          }
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'knobsSection': {
          const input = document.getElementById('knobsManualFile');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'circuitSection': {
          const input = document.getElementById('cktFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'limboSection': {
          const input = document.getElementById('limboFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'pipesSection': {
          const input = document.getElementById('pipesFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'astrologySection': {
          const input = document.getElementById('astrologyFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'hangmanSection': {
          const input = document.getElementById('hangmanFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'simonsSection': {
          const input = document.getElementById('simonsFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'passwordSection': {
          const input = document.getElementById('passwordFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'switchesSection': {
          const input = document.getElementById('switchesFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'logicSection': {
          const input = document.getElementById('logicFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'pianoSection': {
          const input = document.getElementById('pianoFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'searchSection': {
          const input = document.getElementById('srFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'rubiksSection': {
          const input = document.getElementById('rubiksFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'blackjackSection': {
          const input = document.getElementById('blackjackFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'batteriesSection': {
          const input = document.getElementById('batteriesFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'wireplaceSection': {
          const input = document.getElementById('wireplaceFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'laundrySection': {
          const input = document.getElementById('laundryFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'bluescreenSection': {
          const input = document.getElementById('bluescreenFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'balanceSection': {
          const input = document.getElementById('balanceFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'echoSection': {
          const input = document.getElementById('echoFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'simpleWiresSection': {
          const input = document.getElementById('simpleWiresFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
        case 'memorySection': {
          const input = document.getElementById('memoryFileInput');
          if (file && input) feedFileToInput(input, file);
          break;
        }
      }
    }
  }

  // ── ATTACH TO SPECIFIC DROPZONES ─────────────────────────────────
  function attachDropzone(elementOrId, onLoaded, options = {}) {
    const el =
      typeof elementOrId === 'string'
        ? document.getElementById(elementOrId)
        : elementOrId;
    if (!el || el.dataset.ddAttached === '1') return;
    el.dataset.ddAttached = '1';

    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.classList.add('active', 'dragover');
      if (!el.style.borderColor) el.dataset.prevBorder = el.style.borderColor;
      el.style.borderColor = '#f5c542';
    });

    el.addEventListener('dragleave', (e) => {
      e.preventDefault();
      el.classList.remove('active', 'dragover');
      el.style.borderColor = el.dataset.prevBorder || '';
    });

    el.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation(); // Stop document bubble so we don't double process
      el.classList.remove('active', 'dragover');
      el.style.borderColor = el.dataset.prevBorder || '';
      clearHoverHighlight();
      if (e.dataTransfer && claimed.has(e.dataTransfer)) return;

      if (options.multi) {
        handleDataTransferAll(e.dataTransfer, (entries) => {
          if (onLoaded) onLoaded(entries);
        });
      } else {
        handleDataTransfer(e.dataTransfer, (file, img) => {
          if (onLoaded) {
            onLoaded(file, img);
          }
        });
      }
    });
  }

  // ── INIT ALL MODULE DROPZONES ────────────────────────────────────
  function initAllDropzones() {
    // Wires
    attachDropzone('wireDropzone', (file) => {
      feedFileToInput(document.getElementById('wireFileInput'), file);
    });

    // Who's on First
    attachDropzone('whosDropzone', (file) => {
      feedFileToInput(document.getElementById('whosFileInput'), file);
    });

    // Venn
    attachDropzone('vennDropzone', (file) => {
      feedFileToInput(document.getElementById('vennFileInput'), file);
    });

    // Complex Wires
    attachDropzone('cwDiagramDropzone', (file) => {
      feedFileToInput(document.getElementById('cwDiagramFileInput'), file);
    });

    // Button
    attachDropzone('buttonDropzone', (file) => {
      feedFileToInput(document.getElementById('buttonFileInput'), file);
    });

    // Morse
    attachDropzone('morseDropzone', (file) => {
      feedFileToInput(document.getElementById('morseFileInput'), file);
    });

    // N-Queens
    attachDropzone('nqDropZone', (file) => {
      feedFileToInput(document.getElementById('nqFileInput'), file);
    });

    // Chess Slot 1 & Slot 2
    attachDropzone('chessDropzone1', (file) => {
      feedFileToInput(document.getElementById('chessFileInput1'), file);
    });
    attachDropzone('chessDropzone2', (file) => {
      feedFileToInput(document.getElementById('chessFileInput2'), file);
    });

    // Minesweeper
    attachDropzone('msDropzone', (file) => {
      feedFileToInput(document.getElementById('msFileInput'), file);
    });

    // Symbols Module
    ['symRefSlot-0', 'symRefSlot-1', 'symRefSlot-2'].forEach((id, idx) => {
      attachDropzone(id, (file) => {
        feedFileToInput(document.getElementById('symRefInput-' + idx), file);
      });
    });
    attachDropzone('symModSlot', (file) => {
      feedFileToInput(document.getElementById('symModInput'), file);
    });

    // Logic dropzone (supports multi-file batch auto-stage) & explicit stage cards
    attachDropzone('logicDropzone', (entries) => {
      if (typeof window.readLogicPictureForStage === 'function') {
        entries.forEach((entry, idx) => {
          const run = () => window.readLogicPictureForStage(entry.file, entry.img, window.getLogicNextStage?.() || 1);
          if (idx === 0) run();
          else setTimeout(run, idx * 75);
        });
      } else {
        feedFilesSequentially(document.getElementById('logicFileInput'), entries);
      }
    }, { multi: true });
    for (let s = 1; s <= 5; s++) {
      attachDropzone('logicStageCard-' + s, (file, img) => {
        if (typeof window.readLogicPictureForStage === 'function') {
          window.readLogicPictureForStage(file, img, s);
        } else {
          feedFileToInput(document.getElementById('logicFileInput'), file);
        }
      });
    }

    // Circuit, Limbo, Pipes, Astrology, Hangman, Simons, Rubiks, Search, Password, Piano, Switches, Knobs
    attachDropzone('cirDrop', (entries) => feedFilesSequentially(document.getElementById('cktFileInput'), entries), { multi: true });
    attachDropzone('limboDropzone', (file) => feedFileToInput(document.getElementById('limboFileInput'), file));
    attachDropzone('pipesDropzone', (file) => feedFileToInput(document.getElementById('pipesFileInput'), file));
    attachDropzone('astrologyDropzone', (entries) => feedFilesSequentially(document.getElementById('astrologyFileInput'), entries), { multi: true });
    attachDropzone('hangmanDropzone', (file) => feedFileToInput(document.getElementById('hangmanFileInput'), file));
    attachDropzone('simonsDropzone', (entries) => feedFilesSequentially(document.getElementById('simonsFileInput'), entries), { multi: true });
    attachDropzone('rbDrop', (file) => feedFileToInput(document.getElementById('rubiksFileInput'), file));
    attachDropzone('srDropzone', (file) => feedFileToInput(document.getElementById('srFileInput'), file));
    attachDropzone('passwordDropzone', (file) => feedFileToInput(document.getElementById('passwordFileInput'), file));
    attachDropzone('pianoDropzone', (file) => feedFileToInput(document.getElementById('pianoFileInput'), file));
    attachDropzone('switchesDropzone', (file) => feedFileToInput(document.getElementById('switchesFileInput'), file));
    attachDropzone('knobsManualDrop', (entries) => feedFilesSequentially(document.getElementById('knobsManualFile'), entries), { multi: true });
    attachDropzone('wireManualDrop', (file) => feedFileToInput(document.getElementById('wireManualFile'), file));
    attachDropzone('memoryDropzone', (file) => feedFileToInput(document.getElementById('memoryFileInput'), file));

    // Single Maze boxes b1 & b2 attach directly in solver.html via handleBoxDrop -> handleSingleMazeImages
  }

  // ── DOCUMENT-LEVEL GLOBAL SAFETY NET ─────────────────────────────
  // Capture-phase dragenter/dragover prevents Chrome from blocking file drops over textareas/inputs
  // and highlights the hovered module card so users know dropping anywhere inside it targets that module.
  window.addEventListener(
    'dragenter',
    function (e) {
      e.preventDefault();
    },
    true
  );

  window.addEventListener(
    'dragover',
    function (e) {
      e.preventDefault();
      const sec = e.target?.closest?.('.page-section');
      document.querySelectorAll('.page-section.dd-hover').forEach((el) => {
        if (el !== sec) el.classList.remove('dd-hover');
      });
      if (sec) sec.classList.add('dd-hover');
    },
    true
  );

  window.addEventListener(
    'dragleave',
    function (e) {
      if (!e.relatedTarget) clearHoverHighlight();
    },
    false
  );

  window.addEventListener(
    'drop',
    function (e) {
      e.preventDefault();
      clearHoverHighlight();
      // If a dropzone listener already claimed this dataTransfer, don't process twice
      if (e.dataTransfer && claimed.has(e.dataTransfer)) return;
      // Route to hovered module (whole card) or Bomb Auto-Detect when dropped in blank area
      routeDropToActiveModule(e.dataTransfer, e.target);
    },
    false
  );

  // ── GLOBAL PASTE SUPPORT FOR DISCORD LINKS ───────────────────────
  window.addEventListener(
    'paste',
    function (e) {
      // If clipboard contains plain text with image/Discord URL, route to active module —
      // unless the module's own paste handler took it in this same event (most do: it was then
      // fetched and read twice, so e.g. Mines counted one paste as two rounds). Their handlers can
      // run after this one, so look once the event is over; the URL is read now, while it can be.
      const dt = e.clipboardData;
      const textPlain = dt?.getData('text/plain');
      const textHtml = dt?.getData('text/html');
      const url = extractImageUrl(textPlain) || extractImageUrl(textHtml);
      if (!url) return;
      setTimeout(() => {
        if (e.defaultPrevented || (dt && claimed.has(dt))) return;
        routeUrlToActiveModule(url);
      }, 0);
    },
    false
  );

  // Expose API
  window.BombDragDrop = {
    extractImageUrl,
    fetchImageBlob,
    handleDataTransfer,
    handleDataTransferAll,
    feedFileToInput,
    feedFilesSequentially,
    attachDropzone,
    initAllDropzones,
  };

  // Run init on DOMContentLoaded or immediately if already loaded
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAllDropzones);
  } else {
    setTimeout(initAllDropzones, 100);
  }
})();
