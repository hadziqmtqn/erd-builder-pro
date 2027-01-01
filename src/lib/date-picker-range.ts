// Matches the Notes date picker: fifty years back and forty-nine years ahead.
const thisYear = new Date().getFullYear();

export const datePickerStartMonth = new Date(thisYear - 50, 0);
export const datePickerEndMonth = new Date(thisYear + 49, 11);
