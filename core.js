export const STORAGE_KEY = "mat-state-v1";
export const XP_PER_TASK = 10;
export const MILESTONES = [
  { xp: 0, name: "İlk kıvılcım", description: "Adan ve yol arkadaşın seni bekliyor." },
  { xp: 20, name: "Okuma köşesi", description: "Adandaki kitaplık ışıklandı." },
  { xp: 50, name: "Gezginin pusulası", description: "Adana yeni bir seyahat köşesi eklendi." },
  { xp: 90, name: "Hayal bahçesi", description: "Adandaki çiçekler renklendi." },
];

export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function initialState() {
  return {
    version: 1,
    profile: null,
    tasks: [
      { id: "read", title: "Kitabımla 10 dakika", category: "books", repeat: "daily" },
      { id: "travel", title: "Görmek istediğim bir yeri araştır", category: "travel", repeat: "once" },
    ],
    completions: [],
    memories: [],
  };
}

export function totalXP(state) {
  return state.completions.length * XP_PER_TASK;
}

export function islandProgress(state) {
  const xp = totalXP(state);
  const index = MILESTONES.findLastIndex((milestone) => xp >= milestone.xp);
  return { xp, index, current: MILESTONES[index], next: MILESTONES[index + 1] ?? null };
}

export function isCompleted(state, task, day = localDay()) {
  return state.completions.some((entry) =>
    entry.taskId === task.id && (task.repeat === "once" || entry.day === day));
}

function text(value, max) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function validDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validTime(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function completeTask(state, taskId, date = new Date(), id = crypto.randomUUID()) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error("Bu görev artık bulunamıyor.");
  const day = localDay(date);
  if (isCompleted(state, task, day)) throw new Error("Bu görev için ödülünü zaten aldın.");
  const completion = {
    id, taskId, title: task.title, category: task.category, repeat: task.repeat,
    day, at: date.toISOString(),
  };
  return { ...state, completions: [...state.completions, completion] };
}

export function addTask(state, title, category, repeat, id = crypto.randomUUID()) {
  const normalized = title.trim();
  if (!text(normalized, 100)) throw new Error("Görev adı 1–100 karakter olmalı.");
  if (!["books", "travel", "life"].includes(category) || !["once", "daily"].includes(repeat)) {
    throw new Error("Geçerli bir görev türü ve tekrar seç.");
  }
  if (state.tasks.length >= 30) throw new Error("En fazla 30 görev tutabilirsin. Önce eski bir görevi kaldır.");
  if (state.tasks.some((task) => task.title.toLocaleLowerCase("tr") === normalized.toLocaleLowerCase("tr"))) {
    throw new Error("Bu isimde bir görevin zaten var.");
  }
  return { ...state, tasks: [...state.tasks, { id, title: normalized, category, repeat }] };
}

export function memoryText(completion) {
  return `Bugün “${completion.title}” adımını tamamladın. MAT adandaki ışığa küçük bir kıvılcım daha eklendi. Bu sayfa, o gerçek adımın masalsı bir hatırası.`;
}

export function saveMemory(state, completionId, note = "", id = crypto.randomUUID()) {
  const completion = state.completions.find((entry) => entry.id === completionId);
  if (!completion) throw new Error("Bu anının dayandığı görev kaydı bulunamadı.");
  if (state.memories.some((memory) => memory.completionId === completionId)) {
    throw new Error("Bu anı zaten defterinde.");
  }
  if (typeof note !== "string" || note.length > 500) throw new Error("Not en fazla 500 karakter olabilir.");
  return {
    ...state,
    memories: [...state.memories, {
      id, completionId, title: completion.title, day: completion.day,
      text: memoryText(completion), note: note.trim(),
    }],
  };
}

export function validateState(value) {
  const fail = () => { throw new Error("Bu dosya geçerli bir MAT yedeği değil veya desteklenmeyen bir sürüm içeriyor."); };
  if (!value || typeof value !== "object" || value.version !== 1) fail();
  const { profile, tasks, completions, memories } = value;
  if (profile !== null && (!profile || typeof profile !== "object" ||
    typeof profile.name !== "string" || profile.name.length > 40)) fail();
  if (!Array.isArray(tasks) || tasks.length > 30 || !Array.isArray(completions) ||
    completions.length > 50000 || !Array.isArray(memories) || memories.length > 50000) fail();
  const ids = new Set();
  const categoryOK = (category) => ["books", "travel", "life"].includes(category);
  const repeatOK = (repeat) => ["daily", "once"].includes(repeat);
  for (const task of tasks) {
    if (!task || !text(task.id, 100) || ids.has(task.id) || !text(task.title, 100) ||
      !categoryOK(task.category) || !repeatOK(task.repeat)) fail();
    ids.add(task.id);
  }
  const completionIds = new Map();
  const taskHistory = new Map();
  for (const entry of completions) {
    if (!entry || !text(entry.id, 100) || completionIds.has(entry.id) ||
      !text(entry.taskId, 100) || !text(entry.title, 100) ||
      !categoryOK(entry.category) || !repeatOK(entry.repeat) ||
      !validDay(entry.day) || !validTime(entry.at)) fail();
    const history = taskHistory.get(entry.taskId) ?? { repeat: entry.repeat, days: new Set() };
    if (history.repeat !== entry.repeat || history.days.has(entry.day) ||
      (history.repeat === "once" && history.days.size > 0)) fail();
    history.days.add(entry.day);
    taskHistory.set(entry.taskId, history);
    completionIds.set(entry.id, entry);
  }
  for (const task of tasks) {
    const history = taskHistory.get(task.id);
    if (history && history.repeat !== task.repeat) fail();
  }
  const memoryIds = new Set();
  const remembered = new Set();
  for (const memory of memories) {
    if (!memory || !text(memory.id, 100) || memoryIds.has(memory.id) ||
      !completionIds.has(memory.completionId) || remembered.has(memory.completionId) ||
      !text(memory.title, 100) || !validDay(memory.day) ||
      !text(memory.text, 1000) || typeof memory.note !== "string" || memory.note.length > 500) fail();
    const source = completionIds.get(memory.completionId);
    if (memory.title !== source.title || memory.day !== source.day || memory.text !== memoryText(source)) fail();
    memoryIds.add(memory.id);
    remembered.add(memory.completionId);
  }
  return {
    version: 1,
    profile: profile === null ? null : { name: profile.name.trim() },
    tasks: tasks.map(({ id, title, category, repeat }) => ({ id, title, category, repeat })),
    completions: completions.map(({ id, taskId, title, category, repeat, day, at }) =>
      ({ id, taskId, title, category, repeat, day, at })),
    memories: memories.map(({ id, completionId, title, day, text: story, note }) =>
      ({ id, completionId, title, day, text: story, note })),
  };
}

export function parseBackup(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("Dosya okunamadı. MAT üzerinden indirdiğin JSON yedeğini seç.");
  }
  return validateState(value);
}

export function persistState(storage, state) {
  const validated = validateState(state);
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(validated));
  } catch {
    throw new Error("Değişiklik kaydedilemedi. Cihazın depolama alanını ve tarayıcı izinlerini kontrol et; mevcut verilerini yedekle.");
  }
  return validated;
}
