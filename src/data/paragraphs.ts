export interface CompetitionParagraph {
  id: number;
  title: string;
  text: string;
  wordCount: number;
  charCount: number;
}

const RAW_COMMON_PARAGRAPH = {
  id: 1,
  title: 'Campus Smart Sensor & Data Pipeline',
  text:
    "Every morning at 7:30 AM, our university's IoT lab collects live readings from 12 weather nodes mounted across three campus rooftops. Each compact sensor unit measures air temperature, relative humidity, barometric pressure, and ambient light every 60 seconds. A low-power microcontroller reads those raw signals, packages them into clean JSON messages, and sends updates over campus Wi-Fi to a central web server. Before running Python analytics, data science students inspect incoming CSV logs for duplicate rows, missing timestamps, or skewed unit conversions. Last semester, Team 4 noticed that dusty solar panels reduced battery charging efficiency by nearly 18 percent during dry summer afternoons. After adding automated email alerts and a simple maintenance schedule, node uptime improved from 91 to 99.4 percent. Today, more than 450 students check the live dashboard before morning lectures, while campus engineering clubs compare 24-hour rainfall trends across 6 outdoor zones using fast SQL queries. Clean sensor pipelines help teams spot hardware issues early and support reliable research across every department."
};

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function normalizeParagraphText(raw: string): string {
  return raw.replace(/\r\n/g, '\n').trim();
}

export function buildParagraphMeta(
  text: string,
  title = RAW_COMMON_PARAGRAPH.title,
  id = RAW_COMMON_PARAGRAPH.id
): CompetitionParagraph {
  const normalized = normalizeParagraphText(text);
  return {
    id,
    title,
    text: normalized,
    wordCount: countWords(normalized),
    charCount: normalized.length,
  };
}

export const DEFAULT_COMMON_PARAGRAPH: CompetitionParagraph = buildParagraphMeta(
  RAW_COMMON_PARAGRAPH.text,
  RAW_COMMON_PARAGRAPH.title,
  RAW_COMMON_PARAGRAPH.id
);

export const COMPETITION_PARAGRAPHS: CompetitionParagraph[] = [DEFAULT_COMMON_PARAGRAPH];

export function getCommonParagraph(): CompetitionParagraph {
  return DEFAULT_COMMON_PARAGRAPH;
}

export function getParagraphForTeam(_teamNumber: number): CompetitionParagraph {
  return DEFAULT_COMMON_PARAGRAPH;
}
