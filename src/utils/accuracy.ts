import {
  AccuracyAnalysis,
  LineCheckResult,
  ParagraphLine,
  WordHighlightStatus,
  WordTokenState,
} from '../types/competition';

/**
 * Formats milliseconds into MM:SS.d (e.g. 01:42.8) for live stopwatch and MM:SS.cs for final results.
 */
export function formatElapsedTime(ms: number, showCentiseconds = false): string {
  const clamped = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((clamped % 1000) / 100);
  const centis = Math.floor((clamped % 1000) / 10);

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (showCentiseconds) {
    return `${mm}:${ss}.${String(centis).padStart(2, '0')}`;
  }
  return `${mm}:${ss}.${tenths}`;
}

interface RawWordSpan {
  wordIndex: number;
  text: string;
  trailingSpace: string;
  startIndex: number;
  endIndex: number;
}

interface CharToken {
  text: string;
  start: number;
  end: number;
}

function tokenizeWords(input: string): RawWordSpan[] {
  const spans: RawWordSpan[] = [];
  const regex = /(\S+)(\s*)/g;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(input)) !== null) {
    spans.push({
      wordIndex: idx++,
      text: match[1],
      trailingSpace: match[2],
      startIndex: match.index,
      endIndex: match.index + match[1].length,
    });
  }
  return spans;
}

function tokenizeWithSpaces(input: string): CharToken[] {
  const tokens: CharToken[] = [];
  const regex = /\S+|\s+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    tokens.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

/**
 * Partitions an original paragraph into fixed, consistent numbered lines on word boundaries.
 * The concatenation of all line rawSlice strings equals targetText character-for-character.
 */
export function splitParagraphIntoLines(
  targetText: string,
  maxLineChars = 62
): ParagraphLine[] {
  const rawWords = tokenizeWords(targetText);
  if (rawWords.length === 0) {
    return [];
  }

  const lines: ParagraphLine[] = [];
  let lineStartWordIdx = 0;

  while (lineStartWordIdx < rawWords.length) {
    const firstWord = rawWords[lineStartWordIdx];
    let lineEndWordIdx = lineStartWordIdx;

    while (lineEndWordIdx + 1 < rawWords.length) {
      if (rawWords[lineEndWordIdx].trailingSpace.includes('\n')) {
        break;
      }
      const candidateEndWord = rawWords[lineEndWordIdx + 1];
      const candidateDisplayLen = candidateEndWord.endIndex - firstWord.startIndex;
      if (candidateDisplayLen <= maxLineChars) {
        lineEndWordIdx++;
      } else {
        break;
      }
    }

    const lineNumber = lines.length + 1;
    const lastWord = rawWords[lineEndWordIdx];
    const startChar = lineStartWordIdx === 0 ? 0 : firstWord.startIndex;
    const endChar =
      lineEndWordIdx === rawWords.length - 1
        ? targetText.length
        : lastWord.endIndex + lastWord.trailingSpace.length;

    const words: WordTokenState[] = [];
    for (let k = lineStartWordIdx; k <= lineEndWordIdx; k++) {
      const rw = rawWords[k];
      words.push({
        wordIndex: rw.wordIndex,
        lineNumber,
        text: rw.text,
        trailingSpace: rw.trailingSpace,
        startIndex: rw.startIndex,
        endIndex: rw.endIndex,
        status: 'upcoming',
      });
    }

    lines.push({
      lineNumber,
      displayText: targetText.slice(firstWord.startIndex, lastWord.endIndex),
      rawSlice: targetText.slice(startChar, endChar),
      startChar,
      endChar,
      words,
    });

    lineStartWordIdx = lineEndWordIdx + 1;
  }

  return lines;
}

/**
 * Single source of truth: maps the actual typing cursor character index directly
 * to the corresponding word span in targetText.
 * Never depends on visual line wrapping, scroll position, or heuristic word matching.
 */
function getWordIndexFromCharPos(
  charPos: number,
  targetText: string,
  targetWords: WordTokenState[]
): number {
  const n = targetWords.length;
  if (n === 0) return 0;

  const clampedPos = Math.max(0, charPos);
  if (clampedPos >= targetText.length) {
    return n - 1;
  }

  for (let k = 0; k < n; k++) {
    const w = targetWords[k];
    const spanEnd = k < n - 1 ? targetWords[k + 1].startIndex : targetText.length;
    if (clampedPos >= w.startIndex && clampedPos < spanEnd) {
      return k;
    }
  }

  return n - 1;
}

function getLineIndexForTargetOffset(lines: ParagraphLine[], offset: number): number {
  const clamped = Math.max(0, offset);
  for (let idx = 0; idx < lines.length; idx++) {
    if (clamped >= lines[idx].startChar && clamped < lines[idx].endChar) {
      return idx;
    }
  }
  return Math.max(0, lines.length - 1);
}

/**
 * Character-by-character gap alignment mapped to original paragraph lines so an extra/missing
 * word or line never cascades false errors onto subsequent lines.
 */
function markGapErrors(
  typedGap: string,
  targetGap: string,
  targetGapOffset: number,
  targetMatched: Uint8Array,
  lines: ParagraphLine[],
  lineHasError: Uint8Array
): void {
  const m = typedGap.length;
  const n = targetGap.length;

  if (m === 0 && n === 0) return;

  if (m === 0) {
    // Pure omission in targetGap
    for (let j = 0; j < n; j++) {
      const tPos = targetGapOffset + j;
      if (targetMatched[tPos] === 0) {
        lineHasError[getLineIndexForTargetOffset(lines, tPos)] = 1;
      }
    }
    return;
  }

  if (n === 0) {
    // Pure extra characters/lines inserted at targetGapOffset
    const anchor = targetGapOffset;
    lineHasError[getLineIndexForTargetOffset(lines, anchor)] = 1;
    return;
  }

  // Bounded character LCS when gap is reasonable size
  if (m * n <= 250000) {
    const dp = new Uint16Array((m + 1) * (n + 1));
    const width = n + 1;
    for (let i = 1; i <= m; i++) {
      const ch = typedGap[i - 1];
      const row = i * width;
      const prev = (i - 1) * width;
      for (let j = 1; j <= n; j++) {
        if (ch === targetGap[j - 1]) {
          dp[row + j] = dp[prev + j - 1] + 1;
        } else {
          dp[row + j] = dp[prev + j] >= dp[row + j - 1] ? dp[prev + j] : dp[row + j - 1];
        }
      }
    }

    const matchedGapTyped = new Uint8Array(m);
    const matchedGapTarget = new Uint8Array(n);
    let i = m;
    let j = n;
    while (i > 0 && j > 0) {
      if (typedGap[i - 1] === targetGap[j - 1]) {
        matchedGapTyped[i - 1] = 1;
        matchedGapTarget[j - 1] = 1;
        targetMatched[targetGapOffset + j - 1] = 1;
        i--;
        j--;
      } else if (dp[(i - 1) * width + j] >= dp[i * width + (j - 1)]) {
        i--;
      } else {
        j--;
      }
    }

    // Any unmatched target char marks its owning line
    for (let tj = 0; tj < n; tj++) {
      if (matchedGapTarget[tj] === 0) {
        lineHasError[getLineIndexForTargetOffset(lines, targetGapOffset + tj)] = 1;
      }
    }

    // Any unmatched typed char (extra char/space/line) marks the nearest aligned target anchor line
    let lastTargetAnchor = targetGapOffset;
    let ti = 0;
    let tj = 0;
    while (ti < m || tj < n) {
      if (ti < m && tj < n && matchedGapTyped[ti] === 1 && matchedGapTarget[tj] === 1) {
        lastTargetAnchor = targetGapOffset + tj + 1;
        ti++;
        tj++;
      } else if (ti < m && matchedGapTyped[ti] === 0) {
        lineHasError[getLineIndexForTargetOffset(lines, lastTargetAnchor)] = 1;
        ti++;
      } else if (tj < n && matchedGapTarget[tj] === 0) {
        lastTargetAnchor = targetGapOffset + tj;
        tj++;
      } else {
        if (ti < m) ti++;
        if (tj < n) tj++;
      }
    }
    return;
  }

  // Fallback for unusually massive >500-char contiguous mismatch gap: mark all covered target lines
  for (let tj = 0; tj < n; tj++) {
    lineHasError[getLineIndexForTargetOffset(lines, targetGapOffset + tj)] = 1;
  }
}

/**
 * Compares typedText against targetText on exact character-by-character basis, producing:
 * - Neutral word-position highlights (no right/wrong hints during typing)
 * - Consistent line-by-line accuracy status (Line N: Correct | Contains errors)
 *   without revealing words, characters, expected spelling, or per-line error counts.
 */
export function analyzeAccuracy(
  typedText: string,
  targetText: string,
  cursorPosition: number = typedText.length
): AccuracyAnalysis {
  const lines = splitParagraphIntoLines(targetText);
  const allWords: WordTokenState[] = lines.flatMap((l) => l.words);
  const totalChars = targetText.length;
  const typedChars = typedText.length;
  const remainingChars = Math.max(0, totalChars - typedChars);
  const isExactMatch = typedText === targetText;
  const safeCursor = Math.max(0, Math.min(cursorPosition, typedText.length));

  if (isExactMatch) {
    const activeAtCursor = getWordIndexFromCharPos(safeCursor, targetText, allWords);
    const wordStates = allWords.map((w) => ({
      ...w,
      status: 'passed' as WordHighlightStatus,
    }));
    let cursor = 0;
    const passedLines = lines.map((l) => {
      const count = l.words.length;
      const slice = wordStates.slice(cursor, cursor + count);
      cursor += count;
      return { ...l, words: slice };
    });
    return {
      isExactMatch: true,
      typedChars,
      totalChars,
      remainingChars: 0,
      typedProgressPct: 100,
      reachedEnd: true,
      lines: passedLines,
      wordStates,
      activeWordIndex: activeAtCursor,
      lineResults: lines.map((l) => ({ lineNumber: l.lineNumber, hasError: false })),
      errorLineNumbers: [],
    };
  }

  const activeWordIndex = getWordIndexFromCharPos(safeCursor, targetText, allWords);
  const lastTargetWord = allWords.length > 0 ? allWords[allWords.length - 1].text : '';
  const reachedEnd =
    typedText.length >= targetText.length ||
    (typedText.length >= Math.floor(targetText.length * 0.85) &&
      !/\s$/.test(typedText) &&
      lastTargetWord.length > 0 &&
      typedText.endsWith(lastTargetWord));

  const wordStates: WordTokenState[] = allWords.map((w) => {
    let status: WordHighlightStatus = 'upcoming';
    if (w.wordIndex < activeWordIndex) {
      status = 'passed';
    } else if (w.wordIndex === activeWordIndex) {
      status = 'current';
    }
    return { ...w, status };
  });

  let wordCursor = 0;
  const hydratedLines: ParagraphLine[] = lines.map((line) => {
    const count = line.words.length;
    const slice = wordStates.slice(wordCursor, wordCursor + count);
    wordCursor += count;
    return {
      ...line,
      words: slice,
    };
  });

  // Token-level LCS across typedText and targetText (bottom-up DP + forward traceback)
  // Forward traceback binds trailing spaces cleanly to the preceding matched line instead of skipped lines.
  const typedTokens = tokenizeWithSpaces(typedText);
  const targetTokens = tokenizeWithSpaces(targetText);
  const m = typedTokens.length;
  const n = targetTokens.length;

  const dp = new Uint16Array((m + 1) * (n + 1));
  const width = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    const a = typedTokens[i].text;
    const row = i * width;
    const nextRow = (i + 1) * width;
    for (let j = n - 1; j >= 0; j--) {
      if (a === targetTokens[j].text) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        dp[row + j] = dp[nextRow + j] >= dp[row + j + 1] ? dp[nextRow + j] : dp[row + j + 1];
      }
    }
  }

  const matchedPairs: Array<{ ti: number; tj: number }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (typedTokens[i].text === targetTokens[j].text) {
      matchedPairs.push({ ti: i, tj: j });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      i++;
    } else {
      j++;
    }
  }

  const targetMatched = new Uint8Array(targetText.length);
  const lineHasError = new Uint8Array(lines.length);

  let prevTypedOffset = 0;
  let prevTargetOffset = 0;

  for (const pair of matchedPairs) {
    const tTok = typedTokens[pair.ti];
    const rTok = targetTokens[pair.tj];

    if (tTok.start > prevTypedOffset || rTok.start > prevTargetOffset) {
      markGapErrors(
        typedText.slice(prevTypedOffset, tTok.start),
        targetText.slice(prevTargetOffset, rTok.start),
        prevTargetOffset,
        targetMatched,
        hydratedLines,
        lineHasError
      );
    }

    for (let c = rTok.start; c < rTok.end; c++) {
      targetMatched[c] = 1;
    }

    prevTypedOffset = tTok.end;
    prevTargetOffset = rTok.end;
  }

  if (prevTypedOffset < typedText.length || prevTargetOffset < targetText.length) {
    markGapErrors(
      typedText.slice(prevTypedOffset),
      targetText.slice(prevTargetOffset),
      prevTargetOffset,
      targetMatched,
      hydratedLines,
      lineHasError
    );
  }

  const lineResults: LineCheckResult[] = hydratedLines.map((line, idx) => ({
    lineNumber: line.lineNumber,
    hasError: lineHasError[idx] === 1,
  }));

  const errorLineNumbers = lineResults.filter((r) => r.hasError).map((r) => r.lineNumber);

  // Defensive invariant: since typedText !== targetText, at least one line must report an error
  if (errorLineNumbers.length === 0 && hydratedLines.length > 0) {
    let diffIdx = 0;
    const minLen = Math.min(typedText.length, targetText.length);
    while (diffIdx < minLen && typedText[diffIdx] === targetText[diffIdx]) {
      diffIdx++;
    }
    const lineIdx = getLineIndexForTargetOffset(hydratedLines, diffIdx);
    lineResults[lineIdx].hasError = true;
    errorLineNumbers.push(lineResults[lineIdx].lineNumber);
  }

  const typedProgressPct =
    totalChars > 0 ? Math.min(99.9, Math.round((typedChars / totalChars) * 1000) / 10) : 0;

  return {
    isExactMatch: false,
    typedChars,
    totalChars,
    remainingChars,
    typedProgressPct,
    reachedEnd,
    lines: hydratedLines,
    wordStates,
    activeWordIndex,
    lineResults,
    errorLineNumbers,
  };
}
