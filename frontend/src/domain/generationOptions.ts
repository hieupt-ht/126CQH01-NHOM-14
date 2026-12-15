export const aspectOptions = [
  { value: "auto", label: "Ảnh gốc", labelEnglish: "Original", ratio: "1 / 1" },
  { value: "1:1", label: "Vuông", labelEnglish: "Square", ratio: "1 / 1" },
  { value: "16:9", label: "Ngang", labelEnglish: "Landscape", ratio: "16 / 9" },
  { value: "9:16", label: "Dọc", labelEnglish: "Portrait", ratio: "9 / 16" },
  { value: "4:3", label: "Ngang", labelEnglish: "Landscape", ratio: "4 / 3" },
  { value: "3:4", label: "Dọc", labelEnglish: "Portrait", ratio: "3 / 4" },
] as const;
export const styleOptions = [
  { value: "none", label: "Theo mô tả của tôi", labelEnglish: "Use my prompt" },
  { value: "watercolor", label: "Màu nước", labelEnglish: "Watercolor" },
  { value: "cinematic", label: "Điện ảnh", labelEnglish: "Cinematic" },
  { value: "photographic", label: "Ảnh chân thực", labelEnglish: "Photorealistic" },
  { value: "illustration", label: "Minh họa", labelEnglish: "Illustration" },
  { value: "anime", label: "Anime", labelEnglish: "Anime" },
  { value: "oil-painting", label: "Sơn dầu", labelEnglish: "Oil painting" },
  { value: "3d", label: "3D", labelEnglish: "3D" },
  { value: "comic", label: "Truyện tranh", labelEnglish: "Comic" },
  { value: "winter", label: "Mùa đông", labelEnglish: "Winter" },
  { value: "christmas", label: "Giáng sinh", labelEnglish: "Christmas" },
  { value: "tet", label: "Tết Việt Nam", labelEnglish: "Vietnamese New Year" },
  { value: "spring", label: "Mùa xuân", labelEnglish: "Spring" },
  { value: "summer", label: "Mùa hè", labelEnglish: "Summer" },
  { value: "autumn", label: "Mùa thu", labelEnglish: "Autumn" },
  { value: "fairytale", label: "Cổ tích", labelEnglish: "Fairy tale" },
  { value: "space", label: "Vũ trụ", labelEnglish: "Outer space" },
] as const;
export type AspectRatio = typeof aspectOptions[number]["value"];
export type ImageStyle = typeof styleOptions[number]["value"];
