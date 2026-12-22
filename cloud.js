import { validateState } from "./core.js";

export function validateSnapshot(value) {
  if (!value || typeof value !== "object" || !/^\d{4}-\d{2}-\d{2}$/.test(value.day)) {
    throw new Error("Sunucunun MAT yanıtı okunamadı.");
  }
  if (value.account === null) return { account: null, day: value.day, group: null };
  const account = value.account;
  if (!account || !Number.isSafeInteger(account.revision) || account.revision < 1 ||
      typeof account.shareProgress !== "boolean") throw new Error("Hesap kaydı okunamadı.");
  const state = validateState(account.state);
  const group = value.group;
  if (group !== null) {
    if (!group || !Number.isSafeInteger(group.xp) || group.xp < 0 || !Array.isArray(group.tasks) ||
      (group.partner !== null && (!group.partner || group.partner.connected !== true ||
        typeof group.partner.sharing !== "boolean" ||
        (group.partner.sharing ? !Number.isSafeInteger(group.partner.xp) || group.partner.xp < 0 : group.partner.xp !== null)))) {
      throw new Error("Ortak ada kaydı okunamadı.");
    }
    for (const task of group.tasks) {
      if (!task || typeof task.id !== "string" || typeof task.title !== "string" ||
        !["books", "travel", "life"].includes(task.category) || typeof task.mine !== "boolean" ||
        ![0, 1, 2].includes(task.count) || typeof task.rewarded !== "boolean") {
        throw new Error("Ortak görev okunamadı.");
      }
    }
  }
  return { ...value, account: { ...account, state } };
}

export class CloudStore {
  constructor(client, storage, onChange, onError) {
    this.client = client;
    this.storage = storage;
    this.onChange = onChange;
    this.onError = onError;
    this.user = null;
    this.snapshot = null;
    this.ready = false;
    this.busy = false;
    this.refreshing = false;
    this.connected = false;
    this.status = "Hesap kontrol ediliyor…";
    this.epoch = 0;
    this.operation = 0;
  }

  get cacheKey() { return `mat-cloud-v1:${this.user.id}`; }
  get writable() { return this.ready && this.connected && !this.busy && Boolean(this.snapshot?.account); }

  async start() {
    const { data, error } = await this.client.auth.getSession();
    if (error) throw error;
    await this.setSession(data.session);
    this.client.auth.onAuthStateChange((event, session) => {
      if (session?.user.id !== this.user?.id) {
        setTimeout(() => this.setSession(session).catch(this.onError), 0);
      }
    });
  }

  async setSession(session) {
    this.epoch++;
    this.user = session?.user ?? null;
    this.snapshot = null;
    this.connected = false;
    this.busy = false;
    this.refreshing = false;
    this.ready = true;
    if (!this.user) {
      this.status = "Cihaz modu · kayıtların yalnızca bu tarayıcıda.";
      this.onChange(true);
      return;
    }
    this.status = "Hesabın eşitleniyor…";
    try {
      const raw = this.storage.getItem(this.cacheKey);
      if (raw) this.snapshot = validateSnapshot(JSON.parse(raw));
    } catch (error) {
      this.status = `Son kayıt okunamadı: ${error.message}`;
      this.onError(new Error(this.status));
    }
    this.onChange(true);
    await this.refresh();
  }

  accept(value) {
    this.snapshot = validateSnapshot(value);
    this.connected = true;
    this.status = "Bulutla eşitlendi. Çevrimdışıyken yalnızca görüntüleyebilirsin.";
    try {
      this.storage.setItem(this.cacheKey, JSON.stringify(this.snapshot));
    } catch (error) {
      this.status = "Buluta kaydedildi; bu cihazda çevrimdışı kopya saklanamadı. Yedek indir.";
      this.onError(new Error(`${this.status} ${error.message}`));
    }
  }

  async refresh() {
    if (!this.user || this.busy || this.refreshing) return;
    const epoch = this.epoch;
    const operation = this.operation;
    this.refreshing = true;
    try {
      const { data, error } = await this.client.rpc("mat_snapshot");
      if (epoch !== this.epoch || operation !== this.operation) return;
      if (error) throw error;
      this.accept(data);
    } catch (error) {
      if (epoch !== this.epoch || operation !== this.operation) return;
      this.connected = false;
      this.status = `Eşitleme yapılamadı; değişiklikler kapalı. ${error.message}`;
    } finally {
      if (epoch === this.epoch) {
        this.refreshing = false;
        this.onChange(false);
      }
    }
  }

  async rpc(name, args = {}) {
    if (!this.user || !this.connected) throw new Error("Önce internete bağlanıp hesabını yenile.");
    if (this.busy) throw new Error("Önceki işlemin tamamlanmasını bekle.");
    const epoch = this.epoch;
    this.operation++;
    this.busy = true;
    this.onChange(false);
    try {
      const { data, error } = await this.client.rpc(name, args);
      if (epoch !== this.epoch) throw new Error("Hesap değişti. Eski işlemin sonucunu ilgili hesapta kontrol et.");
      if (error) throw error;
      if (name !== "mat_invite") this.accept(data);
      return data;
    } catch (error) {
      if (epoch === this.epoch) {
        this.connected = false;
        this.status = `İşlem doğrulanamadı. Yenilemeden tekrar deneme: ${error.message}`;
      }
      throw error;
    } finally {
      if (epoch === this.epoch) {
        this.busy = false;
        this.onChange(false);
      }
    }
  }

  async signIn() {
    const { error } = await this.client.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: new URL("./", location.href).href,
        scopes: "email profile",
        queryParams: { prompt: "select_account" },
      },
    });
    if (error) throw error;
  }

  async signOut() {
    if (this.busy) throw new Error("Kaydetme tamamlandıktan sonra çıkış yap.");
    this.epoch++;
    const key = this.user ? this.cacheKey : null;
    const { error } = await this.client.auth.signOut({ scope: "local" });
    if (error) throw error;
    if (key) {
      try { this.storage.removeItem(key); }
      catch (error) { this.onError(new Error(`Çıkış yapıldı fakat cihazdaki bulut kopyası silinemedi: ${error.message}`)); }
    }
    await this.setSession(null);
  }
}
