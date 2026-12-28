export function linkKind(url: string): "web" | "herdr" | "file" | "moment" | null;
export function momentOf(url: string): number | undefined;
export function emacsCall(url: string): string[];
export function dayLabel(date: string, today?: string): string;
export function dateKey(date: Date): string;
export function shiftDay(date: string, n: number): string;
export function weekStrip(
	days: readonly { date: string; count: number }[],
	end: string,
	today: string,
	picked: string,
	hits?: readonly { date: string }[] | null,
): { date: string; weekday: string; day: number; dots: number; today: boolean; picked: boolean; open: boolean }[];
export function weekEnd(end: string, date: string, today: string): string;
export function markWords(text: string, query: string, color: string): string;
export function stepDay(days: readonly { date: string }[], date: string, direction: number, today?: string): string | null;
export function panelOf(list: readonly unknown[], id: string): string;
export function speechItems(panel: { elements: readonly { kind: string; id?: string; replyId?: string }[] }, cast?: boolean): { id: string; label: string }[];
