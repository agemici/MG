import {
  STORAGE_KEY, MILESTONES, initialState, localDay, totalXP, islandProgress,
  isCompleted, completeTask, addTask, saveMemory, memoryText, parseBackup, persistState,
} from "./core.js";
import { CloudStore } from "./cloud.js";
import { createClient } from "./vendor/supabase.js";
import { CLOUD_URL, CLOUD_KEY } from "./cloud-config.js";

const $ = (selector) => document.querySelector(selector);
let state = initialState();
let storageBlocked = false;
let activeView = "home";
let selectedCompletion = null;
let confirmation = null;
let toastTimer;
let accountStateKey = "";
let setupShown = false;
const cloud = new CloudStore(createClient(CLOUD_URL, CLOUD_KEY, {
  auth: { flowType: "pkce", storageKey: "mat-auth-v1" },
}), localStorage, cloudChanged, (error) => toast(error.message));

function storageError(message) {
  $("#storage-error").textContent = message;
  $("#storage-error").hidden = false;
}

try {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved !== null) state = parseBackup(saved);
} catch (error) {
  storageBlocked = true;
  storageError(`Değişiklikler durduruldu: ${error.message} Ayarlar’dan mevcut kaydı indir, geçerli bir yedeği geri yükle veya verileri açıkça sıfırla. Mevcut kayıt üzerine yazılmadı.`);
}

function toast(message) {
  clearTimeout(toastTimer);
  const element = $("#toast");
  // Dialogs are in the top layer; keep their feedback in the same accessible layer.
  (document.querySelector("dialog[open]") ?? document.body).append(element);
  element.textContent = message;
  element.hidden = false;
  toastTimer = setTimeout(() => { element.hidden = true; }, 6500);
}

async function guarded(action) {
  try { await action(); } catch (error) { toast(error.message); }
}

function commit(nextState) {
  if (!cloud.ready || cloud.user) throw new Error("Cihaz moduna dönmeden yerel kayıt değiştirilemez.");
  if (storageBlocked) throw new Error("Önce Ayarlar’dan depolama sorununu çöz. Mevcut kaydın korunuyor.");
  state = persistState(localStorage, nextState);
  render();
}

function taskDay() { return cloud.user ? cloud.snapshot?.day ?? localDay() : localDay(); }
function writeBlocked() { return cloud.user ? !cloud.writable : storageBlocked || !cloud.ready; }

async function change(action, nextState) {
  if (writeBlocked()) throw new Error("Değişiklikler kapalı. Hesabını yenile veya depolama uyarısını kontrol et.");
  if (cloud.user) {
    await cloud.rpc("mat_action", { p_revision: cloud.snapshot.account.revision, p_action: action });
  } else {
    commit(nextState());
  }
}

function cloudChanged(accountChanged) {
  if (accountChanged) {
    document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
    selectedCompletion = null;
    confirmation = null;
    $("#invite-code").value = "";
    accountStateKey = "";
    setupShown = false;
  }
  if (cloud.user) {
    state = cloud.snapshot?.account?.state ?? initialState();
  } else if (accountChanged) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      state = raw === null ? initialState() : parseBackup(raw);
      storageBlocked = false;
      $("#storage-error").hidden = true;
    } catch (error) {
      storageBlocked = true;
      storageError(`Cihaz kaydı okunamadı: ${error.message}`);
    }
  }
  renderAccount();
  const key = JSON.stringify([state, taskDay(), writeBlocked()]);
  if (key !== accountStateKey) { render(); accountStateKey = key; }
  if (cloud.user && cloud.connected && cloud.snapshot?.account === null && !setupShown) {
    setupShown = true;
    showView("settings");
  }
  if (cloud.ready && !cloud.user && !state.profile && !storageBlocked && !$("#welcome-dialog").open) {
    $("#welcome-dialog").showModal();
  }
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function emptyState(title, copy) {
  const box = element("div", "empty-state");
  box.append(icon("book"), element("h2", "", title), element("p", "", copy));
  return box;
}

function showView(view, focus = true) {
  activeView = ["home", "tasks", "journal", "settings"].includes(view) ? view : "home";
  document.querySelectorAll(".view").forEach((node) => { node.hidden = node.id !== `view-${activeView}`; });
  document.querySelectorAll(".bottom-nav button").forEach((node) => {
    if (node.dataset.view === activeView) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  });
  if (focus) {
    const heading = $(`#view-${activeView} h1`);
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

function confirmAction(title, copy, callback) {
  $("#confirm-title").textContent = title;
  $("#confirm-body").textContent = copy;
  confirmation = callback;
  $("#confirm-dialog").showModal();
}

function openMemory(id) {
  const completion = state.completions.find((entry) => entry.id === id);
  if (!completion) throw new Error("Görev kaydı bulunamadı.");
  selectedCompletion = id;
  $("#memory-preview").textContent = memoryText(completion);
  $("#memory-note").value = "";
  $("#memory-dialog").showModal();
}

function taskCard(task, removable = false) {
  const completed = isCompleted(state, task, taskDay());
  const card = element("article", `task-card${completed ? " done" : ""}`);
  const symbol = element("span", `task-symbol ${task.category}`);
  symbol.append(icon(task.category === "books" ? "book" : task.category === "travel" ? "compass" : "heart"));
  const copy = element("div", "task-copy");
  copy.append(element("strong", "", task.title), element("span", "task-meta",
    `${task.repeat === "daily" ? "Günlük · senin ritminde" : "Tek seferlik"} · ${completed ? "Tamamlandı" : "+10 XP"}`));
  const actions = element("div", "task-actions");
  const complete = element("button", "complete-button");
  complete.type = "button";
  complete.disabled = completed || writeBlocked();
  complete.setAttribute("aria-label", `${task.title}: ${completed ? "tamamlandı" : "tamamla"}`);
  complete.append(icon("check"));
  complete.addEventListener("click", () => guarded(async () => {
    const before = islandProgress(state).index;
    await change({ type: "completeTask", id: task.id }, () => completeTask(state, task.id));
    const after = islandProgress(state);
    $("#companion-message").textContent = after.index > before
      ? `${after.current.description} Gerçek hayattaki küçük adımın, burada bir iz bıraktı.`
      : "Bu küçük adım adanda bir iz bıraktı. İstersen onu birlikte bir anıya dönüştürelim.";
    const completion = state.completions.findLast((entry) => entry.taskId === task.id);
    if (completion) openMemory(completion.id);
    toast("+10 XP · Adımın kaydedildi. Anı olarak saklamak sana bağlı.");
  }));
  actions.append(complete);
  if (removable) {
    const remove = element("button", "remove-task", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `${task.title}: görevi kaldır`);
    remove.addEventListener("click", () => confirmAction("Bu adımı kaldıralım mı?",
      "Görev listenden kaldırılır. Daha önce kazandığın XP ve kaydettiğin anılar korunur.",
      async () => {
        await change({ type: "removeTask", id: task.id }, () => ({ ...state, tasks: state.tasks.filter((item) => item.id !== task.id) }));
        toast("Görev kaldırıldı; ilerlemen korundu.");
      }));
    remove.disabled = writeBlocked();
    actions.append(remove);
  }
  card.append(symbol, copy, actions);
  return card;
}

function renderTasks() {
  const sorted = [...state.tasks].sort((a, b) => Number(isCompleted(state, a, taskDay())) - Number(isCompleted(state, b, taskDay())));
  for (const [selector, tasks, removable] of [["#home-tasks", sorted.slice(0, 2), false], ["#all-tasks", sorted, true]]) {
    const list = $(selector);
    list.replaceChildren(...tasks.map((task) => taskCard(task, removable)));
    if (!tasks.length) list.append(emptyState("Yeni bir adım için yer var.", "Adımlarım bölümünden sana uygun bir görev ekleyebilirsin."));
  }
}

function formatDay(day) {
  return new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${day}T12:00:00`));
}

function renderJournal() {
  const journal = $("#journal-list");
  journal.replaceChildren();
  if (!state.memories.length) journal.append(emptyState("İlk sayfa seni bekliyor.", "Bir adımı tamamla; dilersen o anı defterine ekle. Hiçbir şey sen istemeden yazılmaz."));
  for (const memory of [...state.memories].reverse()) {
    const card = element("article", "memory-card");
    const time = element("time", "", formatDay(memory.day));
    time.dateTime = memory.day;
    card.append(time, element("h2", "", memory.title), element("p", "", memory.text));
    if (memory.note) card.append(element("p", "memory-note", memory.note));
    const footer = element("footer");
    const remove = element("button", "text-button", "Anıyı sil");
    remove.setAttribute("aria-label", `${memory.title}: anıyı sil`);
    remove.addEventListener("click", () => confirmAction("Bu anı silinsin mi?",
      "Anı ve kişisel notun silinir. Görev geçmişin ve XP’n değişmez; istersen görevden daha sonra yeni bir anı oluşturabilirsin.",
      async () => {
        await change({ type: "removeMemory", id: memory.id }, () => ({ ...state, memories: state.memories.filter((item) => item.id !== memory.id) }));
        toast("Anı ve notun silindi.");
      }));
    remove.disabled = writeBlocked();
    footer.append(element("span", "", "MAT’TAN · GERÇEK ADIM, MASALSI ANLATIM"), remove);
    card.append(footer);
    journal.append(card);
  }
  const remembered = new Set(state.memories.map((memory) => memory.completionId));
  const pending = state.completions.filter((entry) => !remembered.has(entry.id)).reverse();
  $("#pending-memories").replaceChildren();
  for (const completion of pending.slice(0, 20)) {
    const card = element("div", "task-card");
    const copy = element("div", "task-copy");
    copy.append(element("strong", "", completion.title), element("span", "task-meta", formatDay(completion.day)));
    const button = element("button", "secondary-button compact", "Anı oluştur");
    button.addEventListener("click", () => guarded(() => openMemory(completion.id)));
    card.append(copy, button);
    $("#pending-memories").append(card);
  }
  if (!pending.length) $("#pending-memories").append(element("p", "help-text", "Şimdilik bekleyen bir adım yok."));
  if (pending.length > 20) $("#pending-memories").append(element("p", "help-text", "En son 20 adım gösteriliyor. Anıları kaydettikçe önceki adımlar görünür."));
}

function render() {
  const { xp, index, current, next } = islandProgress(state);
  $("#greeting").textContent = state.profile?.name ? `Merhaba, ${state.profile.name} ✦` : "Merhaba ✦";
  $("#today-label").textContent = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", weekday: "short" }).format(new Date());
  $("#xp-count").replaceChildren(document.createTextNode(`${xp} `), element("small", "", "XP"));
  $("#memory-count").textContent = String(state.memories.length);
  $("#island-level").textContent = current.name;
  $("#island-art").dataset.stage = String(index);
  $("#milestone-label").textContent = next ? `${next.name} için ${next.xp - xp} XP` : "Hayal bahçen çiçek açtı. Hikâyen sürüyor.";
  $("#island-progress-fill").style.width = `${Math.min(100, xp / 90 * 100)}%`;
  $("#island-progress").setAttribute("aria-valuenow", String(Math.min(90, xp)));
  if (document.activeElement !== $("#profile-name")) $("#profile-name").value = state.profile?.name ?? "";
  $("#add-task").disabled = writeBlocked();
  $("#profile-form button").disabled = writeBlocked();
  $("#memory-form button[type=submit]").disabled = writeBlocked();
  renderTasks();
  renderJournal();
}

document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
$(".brand").addEventListener("click", (event) => { event.preventDefault(); showView("home"); });
document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
document.querySelectorAll("dialog").forEach((dialog) => dialog.addEventListener("close", () => {
  document.body.append($("#toast"));
}));
$("#welcome-dialog").addEventListener("cancel", (event) => event.preventDefault());
$("#welcome-form").addEventListener("submit", (event) => {
  event.preventDefault();
  guarded(async () => {
    const name = $("#welcome-name").value.trim();
    await change({ type: "profile", name }, () => ({ ...state, profile: { name } }));
    $("#welcome-dialog").close();
    toast("Adan hazır. İlk adımını istediğin zaman seçebilirsin.");
  });
});
$("#profile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  guarded(async () => {
    const name = $("#profile-name").value.trim();
    await change({ type: "profile", name }, () => ({ ...state, profile: { name } }));
    toast("Hitap tercihin kaydedildi.");
  });
});
$("#add-task").addEventListener("click", () => { $("#task-form").reset(); $("#task-dialog").showModal(); });
$("#task-form").addEventListener("submit", (event) => {
  event.preventDefault();
  guarded(async () => {
    const title = $("#task-title").value;
    const category = $("#task-category").value;
    const repeat = $("#task-repeat").value;
    await change({ type: "addTask", title, category, repeat }, () => addTask(state, title, category, repeat));
    $("#task-dialog").close();
    toast("Yeni adımın hazır.");
  });
});
$("#memory-form").addEventListener("submit", (event) => {
  event.preventDefault();
  guarded(async () => {
    const id = selectedCompletion;
    const note = $("#memory-note").value;
    await change({ type: "saveMemory", id, note }, () => saveMemory(state, id, note));
    $("#memory-dialog").close();
    toast(cloud.user ? "Anın özel defterine kaydedildi; eşinle paylaşılmaz." : "Anın yalnızca bu cihazdaki defterine eklendi.");
  });
});
$("#confirm-yes").addEventListener("click", () => guarded(async () => {
  const action = confirmation;
  $("#confirm-dialog").close();
  confirmation = null;
  if (action) await action();
}));
$("#confirm-dialog").addEventListener("close", () => { confirmation = null; });
$("#rest-button").addEventListener("click", () => {
  $("#info-title").textContent = "Bugün olduğun yer de güzel.";
  $("#info-body").textContent = "İstersen bugün burada durabiliriz. Görevlerin seni bekler; hiçbir XP, yapı veya anı kaybetmezsin. Dinlenmek için görev tamamlamana gerek yok. Bu mesaj programını değiştirmez.";
  $("#info-dialog").showModal();
});
$("#island-info").addEventListener("click", () => {
  $("#info-title").textContent = "Adan, adımlarınla renkleniyor.";
  $("#info-body").textContent = `${MILESTONES.map((item) => `${item.xp} XP: ${item.name}`).join(" · ")}. Her tamamlanan görev 10 XP. Soluk görünen köşeler henüz açılmadı. Bu ilk sürümde üç görsel gelişim var; sonrasında da görevler ve anıların birikmeye devam eder.`;
  $("#info-dialog").showModal();
});

function download(content, filename) {
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const anchor = element("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$("#export-data").addEventListener("click", () => guarded(() => {
  if (cloud.user && !cloud.snapshot?.account) throw new Error("İndirilebilecek hesap kaydı henüz yok.");
  const raw = !cloud.user && storageBlocked ? localStorage.getItem(STORAGE_KEY) : JSON.stringify(state, null, 2);
  if (raw === null) throw new Error("İndirilebilecek kayıt bulunamadı.");
  download(raw, `mat-${storageBlocked ? "kurtarma" : "yedek"}-${localDay()}.json`);
  toast("Yedek dosyası hazırlandı. İndirmeler veya Dosyalar uygulamandan kontrol et.");
}));

$("#import-data").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    if (cloud.user || !cloud.ready) throw new Error("Yedek yükleme yalnızca cihaz modunda yapılır. Hesap kaydı üzerine yazılmaz.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Yedek dosyası 10 MB’tan küçük olmalı.");
    const imported = parseBackup(await file.text());
    confirmAction("Bu yedek geri yüklensin mi?",
      `Dosyada ${imported.tasks.length} görev, ${totalXP(imported)} XP ve ${imported.memories.length} anı var. Mevcut kayıtların bunlarla değiştirilir. Önce mevcut verilerini yedeklemeni öneririz.`,
      () => {
        if (cloud.user || !cloud.ready) throw new Error("Hesap değişti. Yedek yükleme iptal edildi.");
        state = persistState(localStorage, imported);
        storageBlocked = false;
        $("#storage-error").hidden = true;
        render();
        toast("Yedek geri yüklendi.");
        if (!state.profile) $("#welcome-dialog").showModal();
      });
  } catch (error) {
    toast(`Yedek yüklenmedi: ${error.message}`);
  }
});

$("#delete-data").addEventListener("click", () => confirmAction("Tüm yerel verilerin silinsin mi?",
  "Bu cihazdaki MAT profili, görevler, ilerleme ve anılar silinecek. Geri alınamaz. Önceden indirdiğin yedekler ise cihazında kalır.",
  () => {
    if (cloud.user || !cloud.ready) throw new Error("Bulut hesabını bu düğmeyle silemezsin. Önce cihaz moduna dön.");
    try { localStorage.removeItem(STORAGE_KEY); } catch { throw new Error("Veriler silinemedi. Tarayıcı depolama izinlerini kontrol et."); }
    state = initialState();
    storageBlocked = false;
    $("#storage-error").hidden = true;
    render();
    showView("home");
    $("#welcome-name").value = "MG";
    $("#welcome-dialog").showModal();
  }));

// Prevent stale tabs from overwriting changes made in another MAT tab.
window.addEventListener("storage", (event) => {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  if (cloud.user || !cloud.ready) return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    state = raw === null ? initialState() : parseBackup(raw);
    storageBlocked = false;
    $("#storage-error").hidden = true;
    document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
    render();
    if (!state.profile) $("#welcome-dialog").showModal();
    toast("Diğer MAT sekmesindeki değişiklikler yüklendi.");
  } catch (error) {
    storageBlocked = true;
    storageError(`Diğer sekmedeki kayıt okunamadı: ${error.message} Değişiklikler durduruldu.`);
  }
});

let renderedDay = localDay();
function checkDay() {
  if (renderedDay !== localDay()) { renderedDay = localDay(); render(); }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkDay(); });
window.addEventListener("focus", checkDay);
setInterval(checkDay, 30000);

render();
showView("home", false);
if (storageBlocked) showView("settings");

function renderAccount() {
  const signedIn = Boolean(cloud.user);
  const snapshot = cloud.snapshot;
  $("#account-status").textContent = cloud.status;
  $("#sync-banner").hidden = !signedIn && cloud.ready;
  $("#sync-banner").textContent = cloud.status;
  $("#account-email").textContent = signedIn ? cloud.user.email ?? "Google hesabın" : "Cihaz modu";
  $("#sign-in").hidden = signedIn;
  $("#sign-in").disabled = !cloud.ready;
  $("#sign-out").hidden = !signedIn;
  $("#sign-out").disabled = cloud.busy;
  $("#refresh-cloud").hidden = !signedIn;
  $("#refresh-cloud").disabled = cloud.busy;
  $("#initialize-account").hidden = !signedIn || !cloud.connected || snapshot?.account !== null;
  $("#start-empty").disabled = cloud.busy;
  $("#migrate-local").disabled = cloud.busy;
  $("#account-sharing").hidden = !signedIn || !snapshot?.account;
  $("#share-progress").checked = snapshot?.account?.shareProgress ?? false;
  $("#share-progress").disabled = !cloud.writable;
  $("#import-data").disabled = signedIn || !cloud.ready;
  $("#import-label").hidden = signedIn;
  $("#delete-data").disabled = signedIn || !cloud.ready;
  $("#storage-title").textContent = signedIn ? "Kişisel hesabın ve yedeklerin" : "Verilerin yalnızca bu cihazda";
  $("#storage-copy").textContent = signedIn
    ? "Kişisel görevlerin ve onayladığın anılar Supabase hesabında saklanır; aynı hesapla açtığın cihazlara eşitlenir. Anıların ve notların eşinle paylaşılmaz. Bu cihazda çevrimdışı kopya tutulur. Proje yöneticisi veritabanına erişebilir."
    : "Görevlerin, adın ve anıların bu tarayıcıda saklanır. Hesaba aktarmayı açıkça onaylamadan buluta gönderilmez.";
  $("#daily-rule").textContent = signedIn
    ? "Bulut günlük görevleri Türkiye saatine (Europe/Istanbul) göre yenilenir. Her adım 10 XP. Kaldırmak kazanılmış XP’yi silmez."
    : "Her adım 10 XP. Günlük görevler cihazının yerel tarihine göre yenilenir. Kaldırmak kazanılmış XP’yi silmez.";
  $("#shared-area").hidden = !signedIn || !snapshot?.account;
  const group = snapshot?.group;
  const paired = Boolean(group?.partner);
  $("#pairing-controls").hidden = paired;
  $("#create-invite").disabled = !cloud.writable;
  $("#accept-invite-form").hidden = Boolean(group);
  $("#accept-invite-form button").disabled = !cloud.writable;
  $("#shared-task-form").hidden = !paired;
  $("#shared-task-form button").disabled = !cloud.writable;
  $("#shared-summary").textContent = !group ? "Biriniz davet oluştursun, diğeri kodu girsin."
    : !paired ? "Davet hazır. İkinci kişinin katılmasını bekliyoruz."
      : `Ortak ada: ${group.xp} XP · ${MILESTONES.findLast((step) => group.xp >= step.xp).name}`;
  $("#partner-progress").textContent = !paired ? "" : group.partner.sharing
    ? `Eşinin kişisel gelişimi: ${group.partner.xp} XP · ${MILESTONES.findLast((step) => group.partner.xp >= step.xp).name}`
    : "Eşinin kişisel ilerlemesi gizli. Ortak görevlerin onayları aşağıda görünür.";
  $("#shared-art").dataset.stage = String(MILESTONES.findLastIndex((step) => (group?.xp ?? 0) >= step.xp));
  const list = $("#shared-tasks");
  list.replaceChildren();
  for (const task of group?.tasks ?? []) {
    const card = element("article", `task-card${task.mine ? " done" : ""}`);
    const copy = element("div", "task-copy");
    copy.append(element("strong", "", task.title), element("span", "task-meta",
      `${task.count}/2 onay · ${task.rewarded ? "Ortak adaya +10 XP verildi" : "İkiniz onaylayınca adaya +10 XP"}`));
    const button = element("button", "secondary-button compact", task.mine ? "Onayladın" : "Ben yaptım");
    button.disabled = task.mine || !cloud.writable;
    button.addEventListener("click", () => guarded(async () => {
      await cloud.rpc("mat_confirm_shared", { p_task_id: task.id });
      toast("+10 kişisel XP. Anı eklemek istersen Anılarım’a geçebilirsin.");
    }));
    card.append(copy, button);
    list.append(card);
  }
}

const sharedArt = $("#island-art svg").cloneNode(true);
sharedArt.querySelectorAll("[id]").forEach((node) => {
  const old = node.id;
  node.id = `shared-${old}`;
  sharedArt.querySelectorAll(`[fill="url(#${old})"]`).forEach((item) => item.setAttribute("fill", `url(#shared-${old})`));
});
sharedArt.setAttribute("aria-label", "İkinizin onayıyla gelişen ortak ada");
$("#shared-art").append(sharedArt);

$("#sign-in").addEventListener("click", () => guarded(() => cloud.signIn()));
$("#welcome-sign-in").addEventListener("click", () => guarded(() => cloud.signIn()));
$("#sign-out").addEventListener("click", () => guarded(() => cloud.signOut()));
$("#refresh-cloud").addEventListener("click", () => guarded(() => cloud.refresh()));
$("#start-empty").addEventListener("click", () => confirmAction("Bu hesap boş başlasın mı?",
  `${cloud.user.email}: Bu cihazdaki kayıt taşınmaz ve silinmez. Yeni hesapla başlayacaksın.`,
  () => cloud.rpc("mat_initialize", { p_state: { ...initialState(), profile: { name: "MG" } } })));
$("#migrate-local").addEventListener("click", () => guarded(() => {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) throw new Error("Bu tarayıcıda aktarılacak kayıt yok. Kayıtların bulunduğu telefondan giriş yap.");
  const imported = parseBackup(raw);
  download(JSON.stringify(imported, null, 2), `mat-yedek-aktarim-${localDay()}.json`);
  confirmAction("Bu cihazın kaydı bu hesaba taşınsın mı?",
    `${cloud.user.email} hesabına ${totalXP(imported)} XP, ${imported.tasks.length} görev ve ${imported.memories.length} anı aktarılacak. Önce indirilen yedeği Dosyalar’da kontrol et. Yerel kayıt silinmez. Başlatılmış hesap üzerine yazılmaz.`,
    () => cloud.rpc("mat_initialize", { p_state: imported }));
}));
$("#share-progress").addEventListener("change", () => {
  const share = $("#share-progress").checked;
  $("#share-progress").checked = cloud.snapshot.account.shareProgress;
  confirmAction(share ? "Kişisel ilerlemen paylaşılsın mı?" : "Kişisel ilerlemen gizlensin mi?",
    share ? "Yalnızca toplam XP ve buna bağlı ada aşaman eşine gösterilir. Görevlerin, notların ve anıların paylaşılmaz. İstediğinde kapatabilirsin."
      : "Eşin kişisel toplam XP ve ada aşamanı artık göremez. Ortak görevler ve ortak ada görünmeye devam eder.",
    () => cloud.rpc("mat_share_progress", { p_share: share }));
});
$("#create-invite").addEventListener("click", () => guarded(async () => {
  $("#invite-code").value = await cloud.rpc("mat_invite");
  await cloud.refresh();
  toast("Davet 48 saat geçerli. Yalnızca eşinle paylaş; yeni davet eskisini geçersiz kılar.");
}));
$("#accept-invite-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const token = $("#join-code").value.trim();
  confirmAction("Bu ortak adaya katılalım mı?", "Bu kodu davet etmek istediğin kişiden aldığından emin ol. İlk sürümde eşleşmeyi uygulamadan değiştirme seçeneği yok.",
    () => cloud.rpc("mat_accept", { p_token: token }));
});
let pendingSharedTask = null;
$("#shared-task-form").addEventListener("submit", (event) => {
  event.preventDefault();
  guarded(async () => {
    const title = $("#shared-task-title").value.trim();
    const category = $("#shared-task-category").value;
    if (!pendingSharedTask || pendingSharedTask.p_title !== title || pendingSharedTask.p_category !== category) {
      pendingSharedTask = { p_id: crypto.randomUUID(), p_title: title, p_category: category };
    }
    await cloud.rpc("mat_add_shared_task", pendingSharedTask);
    pendingSharedTask = null;
    $("#shared-task-form").reset();
    toast("Tek seferlik ortak adım eklendi.");
  });
});

renderAccount();
guarded(async () => {
  try { await cloud.start(); }
  catch (error) {
    cloud.status = `Hesap kontrolü başarısız: ${error.message}. İnterneti kontrol edip sayfayı yeniden yükle. Kayıtların değiştirilmedi.`;
    renderAccount();
    throw error;
  }
});
setInterval(() => { if (!document.hidden) guarded(() => cloud.refresh()); }, 15000);
window.addEventListener("online", () => guarded(() => cloud.refresh()));
window.addEventListener("offline", () => {
  if (cloud.user) {
    cloud.connected = false;
    cloud.status = "Çevrimdışısın · son eşitlenen kayıtlar gösteriliyor. Değişiklik için internet gerekir.";
    cloudChanged(false);
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) guarded(() => cloud.refresh());
});

async function prepareOffline() {
  const status = $("#offline-status");
  if (!("serviceWorker" in navigator) || !window.isSecureContext) {
    status.textContent = "Çevrimdışı kullanım hazır değil. HTTPS üzerinden veya bu bilgisayarda localhost ile aç.";
    return;
  }
  try {
    const registration = await navigator.serviceWorker.register("./sw.js");
    const report = () => {
      if (registration.active) status.textContent = "Çevrimdışı kullanım hazır. İlk yüklemeden sonra internet olmadan açabilirsin.";
    };
    if (registration.active) report();
    const worker = registration.installing ?? registration.waiting;
    if (worker) {
      worker.addEventListener("statechange", () => {
        if (worker.state === "activated") report();
        else if (worker.state === "redundant") status.textContent = "Çevrimdışı hazırlık tamamlanamadı. İnternet bağlantısıyla sayfayı yeniden aç.";
      });
    }
    navigator.serviceWorker.addEventListener("controllerchange", report);
  } catch (error) {
    status.textContent = `Çevrimdışı hazırlık başarısız: ${error.message}`;
  }
}
prepareOffline();
