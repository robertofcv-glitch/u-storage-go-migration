import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
export { formatQuantity, formatAmount, presentationNumberFormatter } from "@shared/numberPresentation"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
