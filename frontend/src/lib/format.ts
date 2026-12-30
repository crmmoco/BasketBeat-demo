import type { ProductCategory, ProductUnit } from "../api/types";

export const categoryLabels: Record<ProductCategory, string> = {
  DAIRY: "Молочное",
  BAKERY: "Выпечка",
  MEAT: "Мясо",
  FISH: "Рыба",
  FRUITS: "Фрукты",
  VEGETABLES: "Овощи",
  DRINKS: "Напитки",
  SWEETS: "Сладкое",
  GRAINS: "Крупы",
  OTHER: "Другое",
};

export const categoryOptions = Object.entries(categoryLabels) as [ProductCategory, string][];

export const unitLabels: Record<ProductUnit, string> = {
  PIECE: "шт.",
  KG: "кг",
  LITER: "л",
  PACK: "уп.",
};

export const unitOptions: [ProductUnit, string][] = [
  ["PIECE", "Штука"],
  ["KG", "Килограмм"],
  ["LITER", "Литр"],
  ["PACK", "Упаковка"],
];

export function formatQuantity(value: number): string {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }).format(value);
}

export function russianCount(value: number, forms: [string, string, string]): string {
  const absolute = Math.abs(value) % 100;
  const lastDigit = absolute % 10;
  const form = absolute > 10 && absolute < 20 ? forms[2] : lastDigit > 1 && lastDigit < 5 ? forms[1] : lastDigit === 1 ? forms[0] : forms[2];
  return value + " " + form;
}

export function formatPrice(value: number | null | undefined): string {
  if (value == null) return "Сумма не указана";
  return new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

export function todayMoscow(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "00";
  return part("year") + "-" + part("month") + "-" + part("day");
}

export function formatDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year!, month! - 1, day!);
  const today = todayMoscow();
  if (value === today) return "Сегодня";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayText = [yesterday.getFullYear(), String(yesterday.getMonth() + 1).padStart(2, "0"), String(yesterday.getDate()).padStart(2, "0")].join("-");
  if (value === yesterdayText) return "Вчера";
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" }).format(date);
}
