import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { startOAuthLogin } from "@/constants/oauth";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";

type Category = "الكل" | "أثاث" | "إلكترونيات" | "مركبات" | "منزل" | "ملابس" | "أخرى";
type MarketTab = "الرئيسية" | "اكتشف" | "المحفوظات" | "حسابي";
type Listing = {
  id: string;
  title: string;
  description: string;
  category: Exclude<Category, "الكل">;
  price: string;
  mode: "بيع" | "مقايضة";
  neighborhood: string;
  createdAt: number;
  example?: boolean;
  remoteId?: number;
  unsynced?: boolean;
};
type Draft = Omit<Listing, "id" | "createdAt" | "example">;
type Notice = { id: string; title: string; body: string; createdAt: number; read: boolean };
type Preferences = { notifications: boolean; neighborhood: string };
type SavedState = { listings: Listing[]; favorites: string[]; draft: Draft; notices: Notice[]; preferences: Preferences; unsyncedDraft: boolean };

const STORAGE_KEY = "alsouq-marketplace-v1";
const CATEGORIES: Exclude<Category, "الكل">[] = ["أثاث", "إلكترونيات", "مركبات", "منزل", "ملابس", "أخرى"];
const TABS: { label: MarketTab; icon: keyof typeof Ionicons.glyphMap; activeIcon: keyof typeof Ionicons.glyphMap }[] = [
  { label: "الرئيسية", icon: "home-outline", activeIcon: "home" },
  { label: "اكتشف", icon: "compass-outline", activeIcon: "compass" },
  { label: "المحفوظات", icon: "heart-outline", activeIcon: "heart" },
  { label: "حسابي", icon: "person-outline", activeIcon: "person" },
];
const SEED_LISTINGS: Listing[] = [
  { id: "sample-chair", title: "كرسي خشب بحالة ممتازة", description: "صناعة محلية، استخدام خفيف", category: "أثاث", price: "٢٥٬٠٠٠", mode: "بيع", neighborhood: "حدة، صنعاء", createdAt: 1730000000000, example: true },
  { id: "sample-phone", title: "هاتف ذكي — ذاكرة ١٢٨ جيجا", description: "نظيف مع الشاحن الأصلي", category: "إلكترونيات", price: "١٢٠٬٠٠٠", mode: "بيع", neighborhood: "تعز، الروضة", createdAt: 1730000000001, example: true },
  { id: "sample-bike", title: "دراجة مناسبة للمدينة", description: "مقاس متوسط، جاهزة للاستخدام", category: "مركبات", price: "مقايضة", mode: "مقايضة", neighborhood: "إب، الظهار", createdAt: 1730000000002, example: true },
  { id: "sample-lamp", title: "مصباح جانبي أنيق", description: "إضاءة دافئة، يعمل بشكل ممتاز", category: "منزل", price: "٨٬٠٠٠", mode: "بيع", neighborhood: "عدن، المنصورة", createdAt: 1730000000003, example: true },
];
const EMPTY_DRAFT: Draft = { title: "", description: "", category: "أثاث", price: "", mode: "بيع", neighborhood: "" };
const DEFAULT_PREFERENCES: Preferences = { notifications: true, neighborhood: "صنعاء" };
const DEFAULT_STATE: SavedState = { listings: [], favorites: [], draft: EMPTY_DRAFT, notices: [], preferences: DEFAULT_PREFERENCES, unsyncedDraft: false };
const CATEGORY_ICONS: Record<Exclude<Category, "الكل">, keyof typeof Ionicons.glyphMap> = {
  أثاث: "bed-outline", إلكترونيات: "phone-portrait-outline", مركبات: "bicycle-outline", منزل: "home-outline", ملابس: "shirt-outline", أخرى: "ellipsis-horizontal-circle-outline",
};
const CARD_COLORS = ["#EFE0D1", "#E8E9DC", "#E9DED8", "#E7E5D6", "#E8DCD0"];

function readSavedState(raw: string | null): SavedState {
  if (!raw) return DEFAULT_STATE;
  const value = JSON.parse(raw) as Partial<SavedState>;
  return {
    listings: Array.isArray(value.listings) ? value.listings : [],
    favorites: Array.isArray(value.favorites) ? value.favorites : [],
    draft: { ...EMPTY_DRAFT, ...(value.draft ?? {}) },
    notices: Array.isArray(value.notices) ? value.notices : [],
    preferences: { ...DEFAULT_PREFERENCES, ...(value.preferences ?? {}) },
    unsyncedDraft: Boolean(value.unsyncedDraft),
  };
}

function fromRemoteListing(item: { id: number; title: string; description: string; category: string; price: string | null; mode: "sale" | "swap"; neighborhood: string; createdAt: Date }): Listing {
  const category = CATEGORIES.includes(item.category as Exclude<Category, "الكل">) ? item.category as Exclude<Category, "الكل"> : "أخرى";
  const numericPrice = item.price ? Number(item.price) : NaN;
  return {
    id: `remote-${item.id}`, remoteId: item.id, title: item.title, description: item.description, category,
    price: item.mode === "swap" ? "مقايضة" : Number.isFinite(numericPrice) ? numericPrice.toLocaleString("ar-YE") : item.price ?? "",
    mode: item.mode === "sale" ? "بيع" : "مقايضة", neighborhood: item.neighborhood, createdAt: item.createdAt.getTime(),
  };
}

function toWesternDigits(value: string) {
  return value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٬,\s]/g, "").replace(/٫/g, ".").replace(/[^0-9.]/g, "");
}

function formatAge(timestamp: number) {
  const minutes = Math.max(1, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 60) return `قبل ${minutes} د`;
  if (minutes < 1440) return `قبل ${Math.floor(minutes / 60)} س`;
  return `قبل ${Math.floor(minutes / 1440)} يوم`;
}

function IconButton({ icon, label, onPress, color = COLORS.ink, badge }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; color?: string; badge?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]} hitSlop={8}>
      <Ionicons name={icon} size={22} color={color} />
      {badge ? <View style={styles.iconBadge} /> : null}
    </Pressable>
  );
}

function SectionHeading({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} hitSlop={8}><Text style={styles.textAction}>{action}</Text></Pressable> : null}
    </View>
  );
}

function ListingCard({ item, saved, onToggleSave }: { item: Listing; saved: boolean; onToggleSave: () => void }) {
  const color = CARD_COLORS[Math.abs(item.id.split("").reduce((sum, letter) => sum + letter.charCodeAt(0), 0)) % CARD_COLORS.length];
  return (
    <View style={styles.listingCard}>
      <View style={[styles.cardArtwork, { backgroundColor: color }]}>
        <View style={styles.artworkGlow} />
        <View style={styles.artworkIconCircle}><Ionicons name={CATEGORY_ICONS[item.category]} size={34} color={COLORS.terracotta} /></View>
        <View style={styles.cardPill}><Text style={styles.cardPillText}>{item.mode}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel={saved ? `إزالة ${item.title} من المحفوظات` : `حفظ ${item.title}`} accessibilityState={{ selected: saved }} onPress={onToggleSave} style={({ pressed }) => [styles.saveButton, pressed && styles.pressed]} hitSlop={6}>
          <Ionicons name={saved ? "heart" : "heart-outline"} size={19} color={saved ? COLORS.terracotta : COLORS.ink} />
        </Pressable>
      </View>
      <View style={styles.cardDetails}>
        <Text style={styles.cardCategory}>{item.category}</Text>
        <Text style={styles.cardTitle} numberOfLines={2}>{item.title}</Text>
        <Text style={styles.cardPrice}>{item.mode === "مقايضة" ? "مقايضة" : `${item.price} ر.ي`}</Text>
        <View style={styles.cardMeta}>
          <Ionicons name="location-outline" size={13} color={COLORS.muted} />
          <Text style={styles.cardMetaText} numberOfLines={1}>{item.neighborhood}</Text>
          <Text style={styles.metaDot}>·</Text>
          <Text style={styles.cardMetaText}>{formatAge(item.createdAt)}</Text>
        </View>
      </View>
    </View>
  );
}

const COLORS = { terracotta: "#A65336", sand: "#F2E7D8", paper: "#FFFCF8", ink: "#342D29", muted: "#8D8178", line: "#E8DDD2", olive: "#68745A", pale: "#F8F1E9", white: "#FFFFFF", red: "#B7493D" };

export default function HomeScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { user, loading: authLoading, error: authError, refresh: refreshAuth } = useAuth();
  const utils = trpc.useUtils();
  const marketQuery = trpc.market.list.useQuery(undefined, { retry: 1, refetchOnWindowFocus: true });
  const mineQuery = trpc.market.mine.useQuery(undefined, { enabled: Boolean(user), retry: 1 });
  const createListing = trpc.market.create.useMutation();
  const archiveListing = trpc.market.archive.useMutation();
  const [activeTab, setActiveTab] = useState<MarketTab>("الرئيسية");
  const [selectedCategory, setSelectedCategory] = useState<Category>("الكل");
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<"post" | "notifications" | "profile" | null>(null);
  const [stored, setStored] = useState<SavedState>(DEFAULT_STATE);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [formError, setFormError] = useState("");

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => setToast(""), 2800);
  }, []);

  const loadLocalData = useCallback(async () => {
    setReady(false);
    setStorageError(null);
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      setStored(readSavedState(raw));
    } catch {
      setStorageError("تعذر تحميل بياناتك المحفوظة.");
      setStored(DEFAULT_STATE);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    loadLocalData();
  }, [loadLocalData]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(stored)).then(() => setStorageError(null)).catch(() => setStorageError("تعذر حفظ التغييرات على هذا الجهاز."));
  }, [ready, stored]);

  useEffect(() => {
    navigation.getParent()?.setOptions({ tabBarStyle: { display: "none" } });
    return () => navigation.getParent()?.setOptions({ tabBarStyle: undefined });
  }, [navigation]);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const update = () => setIsOnline(window.navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const remoteListings = useMemo(() => (marketQuery.data ?? []).map(fromRemoteListing), [marketQuery.data]);
  const allListings = useMemo(() => [...remoteListings, ...SEED_LISTINGS], [remoteListings]);
  const visibleListings = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return allListings.filter((item) => {
      if (activeTab === "المحفوظات" && !stored.favorites.includes(item.id)) return false;
      if (selectedCategory !== "الكل" && item.category !== selectedCategory) return false;
      if (!query) return true;
      return `${item.title} ${item.description} ${item.category} ${item.neighborhood}`.toLocaleLowerCase().includes(query);
    });
  }, [activeTab, allListings, search, selectedCategory, stored.favorites]);
  const exampleVisible = visibleListings.some((item) => item.example);
  const currentDraft = stored.draft;
  const hasUnread = stored.notices.some((notice) => !notice.read);

  const patchDraft = (patch: Partial<Draft>) => setStored((current) => ({ ...current, draft: { ...current.draft, ...patch }, unsyncedDraft: false }));
  const toggleFavorite = (id: string) => setStored((current) => ({ ...current, favorites: current.favorites.includes(id) ? current.favorites.filter((value) => value !== id) : [...current.favorites, id] }));

  const beginPublish = async () => {
    setFormError("");
    if (!user) {
      setModal("post");
      return;
    }
    if (!ready) {
      showToast("جارٍ تجهيز البيانات، حاول بعد لحظات");
      return;
    }
    const { title, description, category, price, mode, neighborhood } = currentDraft;
    const normalizedPrice = mode === "بيع" ? toWesternDigits(price).replace(/(\..*)\./g, "$1") : "";
    if (!title.trim() || !neighborhood.trim() || (mode === "بيع" && (!normalizedPrice || !/^\d{1,10}(?:\.\d{1,2})?$/.test(normalizedPrice)))) {
      setFormError("أكمل العنوان والحي والسعر الصحيح قبل المشاركة.");
      return;
    }
    try {
      await createListing.mutateAsync({
        title: title.trim(), description: description.trim(), category,
        mode: mode === "بيع" ? "sale" : "swap", price: mode === "بيع" ? normalizedPrice : null,
        neighborhood: neighborhood.trim(),
      });
      await Promise.all([utils.market.list.invalidate(), utils.market.mine.invalidate()]);
      const notice: Notice = { id: `shared-${Date.now()}`, title: "تمت مشاركة إعلانك", body: `أصبح إعلان «${title.trim()}» ظاهرًا لجيرانك.`, createdAt: Date.now(), read: false };
      setStored((current) => ({ ...current, draft: EMPTY_DRAFT, unsyncedDraft: false, notices: [notice, ...current.notices] }));
      setModal(null);
      setActiveTab("الرئيسية");
      setSelectedCategory("الكل");
      setSearch("");
      showToast("تمت مشاركة إعلانك مع الجيران");
    } catch {
      setStored((current) => ({ ...current, unsyncedDraft: true }));
      setFormError("تعذر الاتصال بالسوق. بقيت المسودة غير متزامنة على جهازك ولم تُنشر.");
    }
  };

  const archiveOwnListing = async (id: number) => {
    try {
      await archiveListing.mutateAsync({ id });
      await Promise.all([utils.market.mine.invalidate(), utils.market.list.invalidate()]);
      showToast("تم أرشفة الإعلان");
    } catch {
      showToast("تعذر أرشفة الإعلان. حاول مرة أخرى.");
    }
  };

  const openNotifications = () => {
    setStored((current) => ({ ...current, notices: current.notices.map((notice) => ({ ...notice, read: true })) }));
    setModal("notifications");
  };

  const signIn = async () => {
    setBusy(true);
    try {
      await startOAuthLogin();
    } catch {
      setFormError("تعذر فتح تسجيل الدخول. حاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  };

  const renderCards = () => (
    <View style={styles.cardGrid}>
      {visibleListings.map((item) => (
        <ListingCard key={item.id} item={item} saved={stored.favorites.includes(item.id)} onToggleSave={() => toggleFavorite(item.id)} />
      ))}
    </View>
  );

  const renderHome = (discover = false) => (
    <>
      {!discover ? <View style={styles.hero}>
        <View style={styles.heroDecorOne} /><View style={styles.heroDecorTwo} />
        <View style={styles.heroContent}>
          <Text style={styles.heroEyebrow}>من حولك، وبكل سهولة</Text>
          <Text style={styles.heroTitle}>كل شيء يلقى{`\n`}له صاحب</Text>
          <Text style={styles.heroCaption}>بيع، اشترِ أو بدّل بين أهل منطقتك.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="أضف إعلانك الآن" onPress={() => setModal("post")} style={({ pressed }) => [styles.heroButton, pressed && styles.pressed]}>
            <Ionicons name="add" size={19} color={COLORS.terracotta} /><Text style={styles.heroButtonText}>أضف إعلانك</Text>
          </Pressable>
        </View>
        <View style={styles.heroArt}><Ionicons name="storefront" size={68} color="#E6B89E" /><View style={styles.heroArtDot} /></View>
      </View> : <View style={styles.discoverIntro}><Text style={styles.discoverTitle}>اكتشف ما حولك</Text><Text style={styles.discoverSub}>أشياء جميلة تنتظر صاحبها الجديد.</Text></View>}

      <View style={styles.searchWrap}>
        <Ionicons name="search" size={20} color={COLORS.muted} />
        <TextInput value={search} onChangeText={setSearch} placeholder="ابحث عن شيء تحتاجه..." placeholderTextColor="#A89B91" style={styles.searchInput} textAlign="right" returnKeyType="search" accessibilityLabel="ابحث في الإعلانات" />
        {search.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel="مسح البحث" onPress={() => setSearch("")} hitSlop={8}><Ionicons name="close-circle" size={19} color={COLORS.muted} /></Pressable> : null}
      </View>

      <View style={styles.categoryRail}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryRailContent}>
          {(["الكل", ...CATEGORIES] as Category[]).map((category) => {
            const chosen = selectedCategory === category;
            return <Pressable key={category} accessibilityRole="button" accessibilityState={{ selected: chosen }} onPress={() => setSelectedCategory(category)} style={[styles.categoryChip, chosen && styles.categoryChipActive]}>
              {category !== "الكل" ? <Ionicons name={CATEGORY_ICONS[category]} size={16} color={chosen ? COLORS.white : COLORS.terracotta} /> : null}
              <Text style={[styles.categoryChipText, chosen && styles.categoryChipTextActive]}>{category}</Text>
            </Pressable>;
          })}
        </ScrollView>
      </View>

      <View style={styles.feedHeading}>
        <SectionHeading title={activeTab === "المحفوظات" ? "إعلاناتك المحفوظة" : search || selectedCategory !== "الكل" ? "نتائج البحث" : discover ? "تصفّح الإعلانات" : "أحدث الإعلانات"} action={activeTab === "المحفوظات" ? undefined : "عرض الكل"} onAction={() => setActiveTab("اكتشف")} />
        {exampleVisible ? <View style={styles.exampleLabel}><Ionicons name="information-circle-outline" size={14} color={COLORS.olive} /><Text style={styles.exampleLabelText}>أمثلة توضيحية</Text></View> : null}
      </View>

      {marketQuery.isError ? <View style={styles.marketError}><Ionicons name="cloud-offline-outline" size={21} color={COLORS.red} /><Text style={styles.marketErrorText}>تعذر تحميل الإعلانات المشتركة.</Text><Pressable accessibilityRole="button" onPress={() => marketQuery.refetch()} style={styles.retryButton}><Text style={styles.retryText}>أعد المحاولة</Text></Pressable></View> : null}
      {marketQuery.isLoading ? <View style={styles.loadingState}><ActivityIndicator size="small" color={COLORS.terracotta} /><Text style={styles.loadingText}>جارٍ تحميل إعلانات الجيران...</Text></View> : null}
      {stored.unsyncedDraft ? <View style={styles.unsyncedBanner}><Ionicons name="cloud-offline-outline" size={17} color={COLORS.red} /><Text style={styles.unsyncedText}>لديك مسودة غير متزامنة؛ لم تظهر للآخرين ولم تُنشر.</Text></View> : null}
      {visibleListings.length ? renderCards() : (!marketQuery.isLoading ? <View style={styles.emptyState}>
        <View style={styles.emptyIcon}><Ionicons name={activeTab === "المحفوظات" ? "heart-outline" : "search-outline"} size={26} color={COLORS.terracotta} /></View>
        <Text style={styles.emptyTitle}>{activeTab === "المحفوظات" ? "ما حفظت أي إعلان بعد" : "ما لقينا نتائج"}</Text>
        <Text style={styles.emptyBody}>{activeTab === "المحفوظات" ? "اضغط القلب على إعلان عجبك عشان ترجع له." : "جرّب كلمة ثانية أو اختر فئة مختلفة."}</Text>
        {activeTab === "المحفوظات" ? <Pressable accessibilityRole="button" onPress={() => setActiveTab("اكتشف")} style={styles.emptyAction}><Text style={styles.emptyActionText}>اكتشف الإعلانات</Text></Pressable> : null}
      </View> : null)}
      <View style={styles.feedFootnote}><Ionicons name="shield-checkmark-outline" size={15} color={COLORS.olive} /><Text style={styles.feedFootnoteText}>تواصل بأمان، واتفق على اللقاء في مكان عام.</Text></View>
    </>
  );

  const renderProfile = () => (
    <View style={styles.profilePage}>
      <View style={styles.profileTop}><View style={styles.profileAvatar}><Ionicons name={user ? "person" : "person-outline"} size={32} color={COLORS.terracotta} /></View><View style={styles.profileGreeting}><Text style={styles.profileTitle}>{user?.name ? `أهلًا ${user.name}` : "حسابك في السوق"}</Text><Text style={styles.profileSubtitle}>{user?.email ?? (authLoading ? "جارٍ التحقق من الحساب..." : "سجّل الدخول لإدارة إعلاناتك")}</Text></View></View>
      {!user ? <View style={styles.signInCard}><View style={styles.signInIcon}><Ionicons name="lock-closed-outline" size={21} color={COLORS.terracotta} /></View><View style={styles.signInCopy}><Text style={styles.signInTitle}>سجّل الدخول للبدء</Text><Text style={styles.signInBody}>لنشر إعلان أو مزامنة نشاطك، استخدم حسابك الحقيقي.</Text></View><Pressable accessibilityRole="button" disabled={authLoading || busy} onPress={signIn} style={({ pressed }) => [styles.signInButton, (pressed || busy) && styles.pressed, (authLoading || busy) && styles.disabled]}>{busy ? <ActivityIndicator color={COLORS.white} size="small" /> : <Text style={styles.signInButtonText}>تسجيل الدخول</Text>}</Pressable>{authError ? <Pressable accessibilityRole="button" onPress={() => refreshAuth()} style={styles.authRetry}><Text style={styles.authRetryText}>تعذر التحقق · أعد المحاولة</Text></Pressable> : null}</View> : <View style={styles.accountCard}><Ionicons name="checkmark-circle" size={21} color={COLORS.olive} /><Text style={styles.accountCardText}>تم التحقق من حسابك. يمكنك مشاركة إعلاناتك مع الجيران وإدارتها هنا.</Text></View>}

      {user ? <View style={styles.ownListingsSection}>
        <SectionHeading title="إعلاناتي المشتركة" action="تحديث" onAction={() => mineQuery.refetch()} />
        {mineQuery.isLoading ? <View style={styles.loadingState}><ActivityIndicator size="small" color={COLORS.terracotta} /><Text style={styles.loadingText}>جارٍ تحميل إعلاناتك...</Text></View> : null}
        {mineQuery.isError ? <View style={styles.marketError}><Text style={styles.marketErrorText}>تعذر تحميل إعلاناتك.</Text><Pressable accessibilityRole="button" onPress={() => mineQuery.refetch()} style={styles.retryButton}><Text style={styles.retryText}>أعد المحاولة</Text></Pressable></View> : null}
        {(mineQuery.data ?? []).length === 0 && !mineQuery.isLoading && !mineQuery.isError ? <Text style={styles.ownListingsEmpty}>لا توجد إعلانات مشتركة بعد.</Text> : null}
        {(mineQuery.data ?? []).map((item) => <View key={item.id} style={styles.ownListingRow}>
          <View style={styles.ownListingCopy}><Text style={styles.ownListingTitle}>{item.title}</Text><Text style={styles.ownListingStatus}>{item.status === "active" ? "ظاهر للجيران" : "مؤرشف"} · {item.neighborhood}</Text></View>
          {item.status === "active" ? <Pressable accessibilityRole="button" disabled={archiveListing.isPending} onPress={() => archiveOwnListing(item.id)} style={({ pressed }) => [styles.archiveButton, pressed && styles.pressed, archiveListing.isPending && styles.disabled]}><Text style={styles.archiveButtonText}>أرشفة</Text></Pressable> : null}
        </View>)}
      </View> : null}
      {stored.listings.length ? <View style={styles.ownListingsSection}><SectionHeading title="محفوظ على هذا الجهاز فقط" /><Text style={styles.unsyncedText}>هذه الإعلانات المحلية غير منشورة ولا تظهر للجيران.</Text>{stored.listings.map((item) => <Text key={item.id} style={styles.ownListingStatus}>{item.title} · غير متزامن</Text>)}</View> : null}
      <SectionHeading title="تفضيلاتك" />
      <View style={styles.settingsCard}>
        <View style={styles.settingRow}><View style={styles.settingIcon}><Ionicons name="location-outline" size={19} color={COLORS.terracotta} /></View><View style={styles.settingCopy}><Text style={styles.settingTitle}>منطقتك</Text><Text style={styles.settingSub}>لإظهار الإعلانات القريبة منك</Text></View><TextInput value={stored.preferences.neighborhood} onChangeText={(value) => setStored((current) => ({ ...current, preferences: { ...current.preferences, neighborhood: value } }))} accessibilityLabel="منطقتك المحلية" style={styles.neighborhoodInput} textAlign="center" placeholder="المدينة" /></View>
        <View style={styles.settingDivider} />
        <View style={styles.settingRow}><View style={styles.settingIcon}><Ionicons name="notifications-outline" size={19} color={COLORS.terracotta} /></View><View style={styles.settingCopy}><Text style={styles.settingTitle}>تذكيرات السوق</Text><Text style={styles.settingSub}>تنبيهات داخل التطبيق</Text></View><Pressable accessibilityRole="switch" accessibilityLabel="تفعيل تنبيهات السوق" accessibilityState={{ checked: stored.preferences.notifications }} onPress={() => setStored((current) => ({ ...current, preferences: { ...current.preferences, notifications: !current.preferences.notifications } }))} style={[styles.switchTrack, stored.preferences.notifications && styles.switchTrackOn]}><View style={[styles.switchThumb, stored.preferences.notifications && styles.switchThumbOn]} /></Pressable></View>
        <View style={styles.settingDivider} />
        <Pressable accessibilityRole="button" onPress={() => setModal("notifications")} style={styles.settingRow}><View style={styles.settingIcon}><Ionicons name="mail-unread-outline" size={19} color={COLORS.terracotta} /></View><View style={styles.settingCopy}><Text style={styles.settingTitle}>مركز الإشعارات</Text><Text style={styles.settingSub}>{hasUnread ? "لديك إشعارات غير مقروءة" : "عرض تحديثات السوق"}</Text></View><Ionicons name="chevron-back" size={18} color={COLORS.muted} /></Pressable>
      </View>
      <View style={styles.localDataNote}><Ionicons name="phone-portrait-outline" size={16} color={COLORS.muted} /><Text style={styles.localDataText}>تُحفظ مسوداتك ومحفوظاتك على هذا الجهاز.</Text></View>
    </View>
  );

  const renderPostModal = () => (
    <Modal visible={modal === "post"} animationType="slide" transparent onRequestClose={() => setModal(null)}>
      <View style={styles.modalScrim}><KeyboardAvoidingView style={styles.modalKeyboard} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 18) }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}><View><Text style={styles.sheetTitle}>أضف إعلانك</Text><Text style={styles.sheetSub}>وصل غرضك بصاحبه الجديد</Text></View><IconButton icon="close" label="إغلاق" onPress={() => setModal(null)} /></View>
          {!user ? <View style={styles.authGate}>
            <View style={styles.authGateIcon}><Ionicons name="person-circle-outline" size={48} color={COLORS.terracotta} /></View>
            <Text style={styles.authGateTitle}>{authLoading ? "نتحقق من حسابك" : "تحتاج تسجيل الدخول للنشر"}</Text>
            <Text style={styles.authGateBody}>{authLoading ? "انتظر لحظة حتى نجهز حسابك." : "أعلن باسمك الحقيقي وتابع إعلاناتك من حسابك."}</Text>
            {authError ? <Pressable accessibilityRole="button" onPress={() => refreshAuth()} style={styles.authRetry}><Text style={styles.authRetryText}>تعذر التحقق · أعد المحاولة</Text></Pressable> : null}
            <Pressable accessibilityRole="button" disabled={authLoading || busy} onPress={signIn} style={({ pressed }) => [styles.primaryButton, (pressed || busy) && styles.pressed, (authLoading || busy) && styles.disabled]}>{busy ? <ActivityIndicator color={COLORS.white} /> : <><Ionicons name="log-in-outline" size={19} color={COLORS.white} /><Text style={styles.primaryButtonText}>تسجيل الدخول للمتابعة</Text></>}</Pressable>
          </View> : <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.formContent}>
            {formError ? <View style={styles.formError}><Ionicons name="alert-circle-outline" size={17} color={COLORS.red} /><Text style={styles.formErrorText}>{formError}</Text></View> : null}
            <Text style={styles.inputLabel}>عنوان الإعلان <Text style={styles.required}>*</Text></Text>
            <TextInput value={currentDraft.title} onChangeText={(value) => patchDraft({ title: value })} placeholder="مثال: طاولة طعام بحالة جيدة" placeholderTextColor="#A89B91" style={styles.formInput} textAlign="right" maxLength={70} accessibilityLabel="عنوان الإعلان" />
            <Text style={styles.inputLabel}>التفاصيل</Text>
            <TextInput value={currentDraft.description} onChangeText={(value) => patchDraft({ description: value })} placeholder="أضف تفاصيل تساعد المشتري" placeholderTextColor="#A89B91" style={[styles.formInput, styles.multilineInput]} textAlign="right" multiline maxLength={220} accessibilityLabel="تفاصيل الإعلان" />
            <Text style={styles.inputLabel}>الفئة</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.formCategories}>{CATEGORIES.map((category) => <Pressable key={category} accessibilityRole="button" accessibilityState={{ selected: currentDraft.category === category }} onPress={() => patchDraft({ category })} style={[styles.formCategory, currentDraft.category === category && styles.formCategorySelected]}><Text style={[styles.formCategoryText, currentDraft.category === category && styles.formCategoryTextSelected]}>{category}</Text></Pressable>)}</ScrollView>
            <Text style={styles.inputLabel}>نوع الإعلان</Text>
            <View style={styles.modeOptions}>{(["بيع", "مقايضة"] as const).map((mode) => <Pressable key={mode} accessibilityRole="radio" accessibilityState={{ selected: currentDraft.mode === mode }} onPress={() => patchDraft({ mode })} style={[styles.modeOption, currentDraft.mode === mode && styles.modeOptionSelected]}><Ionicons name={mode === "بيع" ? "pricetag-outline" : "swap-horizontal-outline"} size={18} color={currentDraft.mode === mode ? COLORS.terracotta : COLORS.muted} /><Text style={[styles.modeOptionText, currentDraft.mode === mode && styles.modeOptionTextSelected]}>{mode}</Text></Pressable>)}</View>
            {currentDraft.mode === "بيع" ? <><Text style={styles.inputLabel}>السعر بالريال اليمني <Text style={styles.required}>*</Text></Text><TextInput value={currentDraft.price} onChangeText={(value) => patchDraft({ price: value })} placeholder="مثال: ٢٥٬٠٠٠" placeholderTextColor="#A89B91" style={styles.formInput} textAlign="right" keyboardType="decimal-pad" accessibilityLabel="السعر بالريال اليمني" /></> : <Text style={styles.exchangeHint}>سيظهر إعلانك معروضًا للمقايضة.</Text>}
            <Text style={styles.inputLabel}>الحي أو المنطقة <Text style={styles.required}>*</Text></Text>
            <TextInput value={currentDraft.neighborhood} onChangeText={(value) => patchDraft({ neighborhood: value })} placeholder="مثال: حدة، صنعاء" placeholderTextColor="#A89B91" style={styles.formInput} textAlign="right" accessibilityLabel="الحي أو المنطقة" />
            <Pressable accessibilityRole="button" disabled={!ready || createListing.isPending} onPress={beginPublish} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed, (!ready || createListing.isPending) && styles.disabled]}>{createListing.isPending ? <ActivityIndicator color={COLORS.white} size="small" /> : <Ionicons name="paper-plane-outline" size={18} color={COLORS.white} />}<Text style={styles.primaryButtonText}>{createListing.isPending ? "جارٍ مشاركة الإعلان..." : ready ? "شارك مع الجيران" : "جارٍ تحميل بياناتك..."}</Text></Pressable>
            <Text style={styles.formFootnote}>سيظهر الإعلان للجيران بعد نجاح الاتصال. المسودة محفوظة على جهازك.</Text>
          </ScrollView>}
        </View>
      </KeyboardAvoidingView></View>
    </Modal>
  );

  const renderNotificationsModal = () => (
    <Modal visible={modal === "notifications"} animationType="slide" transparent onRequestClose={() => setModal(null)}>
      <View style={styles.modalScrim}><View style={[styles.sheet, styles.notificationSheet, { paddingBottom: Math.max(insets.bottom, 18) }]}>
        <View style={styles.sheetHandle} /><View style={styles.sheetHeader}><View><Text style={styles.sheetTitle}>الإشعارات</Text><Text style={styles.sheetSub}>تحديثاتك في السوق المحلي</Text></View><IconButton icon="close" label="إغلاق مركز الإشعارات" onPress={() => setModal(null)} /></View>
        {stored.notices.length ? <ScrollView contentContainerStyle={styles.noticeList}>{stored.notices.map((notice) => <View key={notice.id} style={styles.noticeRow}><View style={styles.noticeIcon}><Ionicons name="notifications-outline" size={19} color={COLORS.terracotta} /></View><View style={styles.noticeCopy}><Text style={styles.noticeTitle}>{notice.title}</Text><Text style={styles.noticeBody}>{notice.body}</Text><Text style={styles.noticeTime}>{formatAge(notice.createdAt)}</Text></View>{!notice.read ? <View style={styles.unreadDot} /> : null}</View>)}</ScrollView> : <View style={styles.noticeEmpty}><View style={styles.emptyIcon}><Ionicons name="notifications-off-outline" size={25} color={COLORS.terracotta} /></View><Text style={styles.emptyTitle}>ما عندك إشعارات الآن</Text><Text style={styles.emptyBody}>سنحتفظ بتحديثات السوق هنا.</Text></View>}
      </View></View>
    </Modal>
  );

  const loading = !ready;
  const errorMessage = storageError;

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="dark-content" />
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, 8) + 7 }]}>
        <View style={styles.brandGroup}><View style={styles.brandMark}><Ionicons name="storefront" size={19} color={COLORS.white} /></View><View><Text style={styles.brandName}>السوق اليمني</Text><View style={styles.locationLine}><Ionicons name="location" size={11} color={COLORS.terracotta} /><Text style={styles.locationText}>{stored.preferences.neighborhood || "اليمن"}</Text></View></View></View>
        <View style={styles.headerActions}><IconButton icon="notifications-outline" label="فتح الإشعارات" badge={hasUnread} onPress={openNotifications} /><IconButton icon="add-circle-outline" label="إضافة إعلان" color={COLORS.terracotta} onPress={() => setModal("post")} /></View>
      </View>

      {isOnline === false ? <View style={styles.offlineBanner}><Ionicons name="cloud-offline-outline" size={15} color={COLORS.red} /><Text style={styles.offlineText}>أنت دون اتصال. تظهر الإعلانات المحفوظة على جهازك.</Text><Pressable accessibilityRole="button" accessibilityLabel="إعادة المحاولة" onPress={() => { loadLocalData(); marketQuery.refetch(); if (user) mineQuery.refetch(); showToast("نعيد الاتصال بالسوق"); }}><Ionicons name="refresh" size={17} color={COLORS.terracotta} /></Pressable></View> : null}
      {errorMessage ? <View style={styles.errorBanner}><Ionicons name="alert-circle-outline" size={17} color={COLORS.red} /><Text style={styles.errorText}>{errorMessage}</Text><Pressable accessibilityRole="button" onPress={() => loadLocalData()} style={styles.retryButton}><Text style={styles.retryText}>أعد المحاولة</Text></Pressable></View> : null}

      {activeTab === "حسابي" ? <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.mainScroll}>{renderProfile()}</ScrollView> : <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.mainScroll}>
        {renderHome(activeTab === "اكتشف")}
        {loading ? <View style={styles.loadingState}><ActivityIndicator size="small" color={COLORS.terracotta} /><Text style={styles.loadingText}>جارٍ تحميل إعلاناتك المحفوظة...</Text></View> : null}
      </ScrollView>}

      <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 9) }]}>
        {TABS.map((tab) => {
          const selected = activeTab === tab.label;
          return <Pressable key={tab.label} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected }} onPress={() => setActiveTab(tab.label)} style={({ pressed }) => [styles.tabButton, pressed && styles.pressed]}>
            <View style={[styles.tabIconWrap, selected && styles.tabIconSelected]}><Ionicons name={selected ? tab.activeIcon : tab.icon} size={20} color={selected ? COLORS.terracotta : COLORS.muted} />{tab.label === "المحفوظات" && stored.favorites.length > 0 ? <View style={styles.tabCount}><Text style={styles.tabCountText}>{Math.min(stored.favorites.length, 9)}</Text></View> : null}</View>
            <Text style={[styles.tabLabel, selected && styles.tabLabelSelected]}>{tab.label}</Text>
          </Pressable>;
        })}
      </View>

      {toast ? <View accessibilityLiveRegion="polite" style={[styles.toast, { bottom: 86 + Math.max(insets.bottom, 9) }]}><Ionicons name="checkmark-circle" size={18} color={COLORS.white} /><Text style={styles.toastText}>{toast}</Text></View> : null}
      {renderPostModal()}{renderNotificationsModal()}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.sand },
  topBar: { minHeight: 69, paddingHorizontal: 21, paddingBottom: 12, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", backgroundColor: COLORS.sand },
  brandGroup: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  brandMark: { width: 38, height: 38, borderRadius: 14, backgroundColor: COLORS.terracotta, alignItems: "center", justifyContent: "center" },
  brandName: { color: COLORS.ink, fontSize: 17, fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  locationLine: { flexDirection: "row-reverse", alignItems: "center", gap: 3, marginTop: 1 },
  locationText: { color: COLORS.muted, fontSize: 11, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  headerActions: { flexDirection: "row-reverse", gap: 9 },
  iconButton: { width: 40, height: 40, borderRadius: 14, backgroundColor: COLORS.paper, alignItems: "center", justifyContent: "center", position: "relative", borderWidth: 1, borderColor: "#EEE5DC" },
  iconBadge: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.terracotta, borderWidth: 1, borderColor: COLORS.paper, position: "absolute", top: 8, right: 8 },
  pressed: { opacity: 0.72, transform: [{ scale: 0.98 }] },
  mainScroll: { paddingHorizontal: 19, paddingTop: 7, paddingBottom: 22 },
  hero: { minHeight: 193, borderRadius: 23, backgroundColor: COLORS.terracotta, paddingHorizontal: 19, paddingVertical: 19, overflow: "hidden", flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginBottom: 19 },
  heroContent: { zIndex: 2, alignItems: "flex-end", flex: 1 },
  heroEyebrow: { color: "#F4D8C8", fontSize: 11, fontWeight: "600", marginBottom: 5, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  heroTitle: { color: COLORS.white, fontSize: 26, lineHeight: 32, textAlign: "right", fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  heroCaption: { color: "#F7E5D9", fontSize: 12, marginTop: 5, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  heroButton: { height: 37, backgroundColor: COLORS.paper, borderRadius: 13, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", paddingHorizontal: 12, gap: 5, marginTop: 12 },
  heroButtonText: { color: COLORS.terracotta, fontSize: 12, fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  heroArt: { width: 99, height: 117, alignItems: "center", justifyContent: "center", borderRadius: 40, backgroundColor: "#95472F", transform: [{ rotate: "-7deg" }], marginLeft: 8 },
  heroArtDot: { position: "absolute", width: 17, height: 17, borderRadius: 9, backgroundColor: "#E4AD8F", top: 12, left: 11 },
  heroDecorOne: { position: "absolute", width: 140, height: 140, borderRadius: 80, backgroundColor: "#B76346", top: -76, right: 99 },
  heroDecorTwo: { position: "absolute", width: 100, height: 100, borderRadius: 55, borderWidth: 1, borderColor: "#BA694A", bottom: -72, left: 72 },
  discoverIntro: { paddingTop: 14, paddingBottom: 19, alignItems: "flex-end" },
  discoverTitle: { fontSize: 25, fontWeight: "800", color: COLORS.ink, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  discoverSub: { marginTop: 3, fontSize: 13, color: COLORS.muted, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  searchWrap: { height: 49, paddingHorizontal: 14, flexDirection: "row-reverse", alignItems: "center", gap: 9, borderRadius: 16, backgroundColor: COLORS.paper, borderWidth: 1, borderColor: COLORS.line, marginBottom: 14 },
  searchInput: { flex: 1, fontSize: 13, color: COLORS.ink, paddingVertical: 0, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  categoryRail: { marginHorizontal: -19, marginBottom: 19 },
  categoryRailContent: { paddingHorizontal: 19, gap: 8, flexDirection: "row-reverse" },
  categoryChip: { minHeight: 37, borderRadius: 13, backgroundColor: COLORS.paper, borderColor: COLORS.line, borderWidth: 1, paddingHorizontal: 12, flexDirection: "row-reverse", alignItems: "center", gap: 5 },
  categoryChipActive: { backgroundColor: COLORS.terracotta, borderColor: COLORS.terracotta },
  categoryChipText: { color: COLORS.ink, fontSize: 12, fontWeight: "600", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  categoryChipTextActive: { color: COLORS.white },
  feedHeading: { marginBottom: 10 },
  sectionHeading: { minHeight: 28, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },
  sectionTitle: { color: COLORS.ink, fontSize: 17, fontWeight: "800", textAlign: "right", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  textAction: { color: COLORS.terracotta, fontSize: 12, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  exampleLabel: { alignSelf: "flex-end", flexDirection: "row-reverse", alignItems: "center", gap: 3, marginTop: 3, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, backgroundColor: "#E8EBDD" },
  exampleLabelText: { color: COLORS.olive, fontSize: 10, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  cardGrid: { flexDirection: "row-reverse", flexWrap: "wrap", justifyContent: "space-between", rowGap: 12 },
  listingCard: { width: "48.5%", borderRadius: 17, backgroundColor: COLORS.paper, overflow: "hidden", borderWidth: 1, borderColor: "#EEE4DA" },
  cardArtwork: { height: 121, alignItems: "center", justifyContent: "center", position: "relative", overflow: "hidden" },
  artworkGlow: { width: 104, height: 104, borderRadius: 60, backgroundColor: "rgba(255,255,255,0.28)", position: "absolute", top: -37, left: -22 },
  artworkIconCircle: { width: 67, height: 67, borderRadius: 24, backgroundColor: "rgba(255,252,248,0.72)", alignItems: "center", justifyContent: "center", transform: [{ rotate: "-6deg" }] },
  cardPill: { position: "absolute", left: 8, top: 8, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: "rgba(255,252,248,0.9)" },
  cardPillText: { fontSize: 9, color: COLORS.ink, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  saveButton: { position: "absolute", right: 8, top: 7, width: 32, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 11, backgroundColor: "rgba(255,252,248,0.9)" },
  cardDetails: { paddingHorizontal: 10, paddingTop: 9, paddingBottom: 10, alignItems: "flex-end" },
  cardCategory: { color: COLORS.terracotta, fontSize: 10, fontWeight: "700", marginBottom: 3, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  cardTitle: { width: "100%", minHeight: 36, textAlign: "right", color: COLORS.ink, fontSize: 12, lineHeight: 17, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  cardPrice: { width: "100%", textAlign: "right", marginTop: 5, color: COLORS.terracotta, fontSize: 13, fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  cardMeta: { width: "100%", flexDirection: "row-reverse", alignItems: "center", gap: 3, marginTop: 7 },
  cardMetaText: { flexShrink: 1, color: COLORS.muted, fontSize: 9, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  metaDot: { color: COLORS.muted, fontSize: 10 },
  feedFootnote: { marginTop: 16, marginBottom: 4, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 5 },
  feedFootnoteText: { color: COLORS.muted, fontSize: 10, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  emptyState: { minHeight: 224, justifyContent: "center", alignItems: "center", paddingHorizontal: 24, backgroundColor: COLORS.paper, borderRadius: 19, borderWidth: 1, borderColor: COLORS.line },
  emptyIcon: { width: 52, height: 52, borderRadius: 18, backgroundColor: "#F6E8DC", alignItems: "center", justifyContent: "center", marginBottom: 9 },
  emptyTitle: { color: COLORS.ink, fontSize: 15, fontWeight: "800", textAlign: "center", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  emptyBody: { color: COLORS.muted, fontSize: 12, lineHeight: 19, textAlign: "center", marginTop: 5, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  emptyAction: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 11, backgroundColor: COLORS.terracotta, marginTop: 13 },
  emptyActionText: { color: COLORS.white, fontSize: 12, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  loadingState: { padding: 18, alignItems: "center", justifyContent: "center", flexDirection: "row-reverse", gap: 8 },
  loadingText: { color: COLORS.muted, fontSize: 12, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  offlineBanner: { marginHorizontal: 18, marginBottom: 8, flexDirection: "row-reverse", alignItems: "center", gap: 6, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12, backgroundColor: "#F8E8E4" },
  offlineText: { flex: 1, color: COLORS.red, textAlign: "right", fontSize: 11, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  marketError: { marginBottom: 10, padding: 11, borderRadius: 12, backgroundColor: "#FBE9E6", flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 7 },
  marketErrorText: { flex: 1, color: COLORS.red, fontSize: 11, textAlign: "right", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  unsyncedBanner: { flexDirection: "row-reverse", alignItems: "center", gap: 7, padding: 10, marginBottom: 10, backgroundColor: "#FBE9E6", borderRadius: 12 },
  unsyncedText: { flex: 1, textAlign: "right", color: COLORS.red, fontSize: 11, lineHeight: 17, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  errorBanner: { marginHorizontal: 18, marginBottom: 8, paddingHorizontal: 10, paddingVertical: 8, flexDirection: "row-reverse", alignItems: "center", gap: 6, borderRadius: 12, backgroundColor: "#FBE9E6" },
  errorText: { flex: 1, color: COLORS.red, textAlign: "right", fontSize: 11, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  retryButton: { paddingHorizontal: 9, paddingVertical: 6, borderRadius: 9, backgroundColor: COLORS.white },
  retryText: { color: COLORS.terracotta, fontSize: 11, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  bottomBar: { minHeight: 67, flexDirection: "row-reverse", backgroundColor: COLORS.paper, borderTopWidth: 1, borderTopColor: COLORS.line, paddingHorizontal: 13, paddingTop: 7 },
  tabButton: { flex: 1, minHeight: 51, alignItems: "center", justifyContent: "center", gap: 2 },
  tabIconWrap: { minWidth: 52, height: 29, borderRadius: 11, alignItems: "center", justifyContent: "center", position: "relative" },
  tabIconSelected: { backgroundColor: "#F5E8DD" },
  tabCount: { position: "absolute", top: -1, right: 7, minWidth: 14, height: 14, borderRadius: 8, backgroundColor: COLORS.terracotta, alignItems: "center", justifyContent: "center" },
  tabCountText: { color: COLORS.white, fontSize: 8, fontWeight: "800" },
  tabLabel: { color: COLORS.muted, fontSize: 10, fontWeight: "600", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  tabLabelSelected: { color: COLORS.terracotta, fontWeight: "800" },
  toast: { position: "absolute", left: 24, right: 24, minHeight: 47, paddingHorizontal: 15, borderRadius: 15, backgroundColor: COLORS.ink, alignItems: "center", justifyContent: "center", flexDirection: "row-reverse", gap: 8, elevation: 8 },
  toastText: { color: COLORS.white, textAlign: "right", fontSize: 12, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  profilePage: { paddingTop: 10 },
  profileTop: { flexDirection: "row-reverse", alignItems: "center", gap: 13, paddingVertical: 12, marginBottom: 15 },
  profileAvatar: { width: 63, height: 63, borderRadius: 23, backgroundColor: "#F1DED0", alignItems: "center", justifyContent: "center" },
  profileGreeting: { flex: 1, alignItems: "flex-end" },
  profileTitle: { color: COLORS.ink, fontSize: 20, fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  profileSubtitle: { color: COLORS.muted, fontSize: 12, marginTop: 3, textAlign: "right", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  signInCard: { borderRadius: 19, backgroundColor: COLORS.paper, borderWidth: 1, borderColor: COLORS.line, padding: 16, alignItems: "flex-end", marginBottom: 22 },
  signInIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: "#F6E8DC", alignItems: "center", justifyContent: "center", marginBottom: 8 },
  signInCopy: { alignItems: "flex-end" },
  signInTitle: { color: COLORS.ink, fontSize: 15, fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  signInBody: { color: COLORS.muted, fontSize: 12, lineHeight: 19, textAlign: "right", marginTop: 4, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  signInButton: { minHeight: 42, paddingHorizontal: 16, borderRadius: 13, backgroundColor: COLORS.terracotta, alignItems: "center", justifyContent: "center", marginTop: 13, minWidth: 124 },
  signInButtonText: { color: COLORS.white, fontSize: 12, fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  authRetry: { marginTop: 8, paddingVertical: 7, paddingHorizontal: 4 },
  authRetryText: { color: COLORS.red, fontSize: 11, textAlign: "right", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  accountCard: { flexDirection: "row-reverse", alignItems: "center", gap: 9, backgroundColor: "#EDF0E8", borderRadius: 15, padding: 14, marginBottom: 22 },
  accountCardText: { flex: 1, color: COLORS.olive, textAlign: "right", fontSize: 12, lineHeight: 18, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  ownListingsSection: { marginBottom: 20 },
  ownListingsEmpty: { textAlign: "right", padding: 12, color: COLORS.muted, backgroundColor: COLORS.paper, borderRadius: 12, fontSize: 11, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  ownListingRow: { minHeight: 60, flexDirection: "row-reverse", alignItems: "center", gap: 10, paddingHorizontal: 11, marginTop: 7, borderRadius: 13, backgroundColor: COLORS.paper, borderWidth: 1, borderColor: COLORS.line },
  ownListingCopy: { flex: 1, alignItems: "flex-end" },
  ownListingTitle: { color: COLORS.ink, textAlign: "right", fontSize: 12, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  ownListingStatus: { color: COLORS.muted, textAlign: "right", fontSize: 10, marginTop: 3, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  archiveButton: { minHeight: 32, paddingHorizontal: 11, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: "#F8E8E4" },
  archiveButtonText: { color: COLORS.red, fontSize: 11, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  settingsCard: { backgroundColor: COLORS.paper, borderRadius: 18, borderWidth: 1, borderColor: COLORS.line, paddingHorizontal: 13, marginTop: 5 },
  settingRow: { minHeight: 68, flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  settingIcon: { width: 35, height: 35, borderRadius: 12, backgroundColor: "#F6E8DC", alignItems: "center", justifyContent: "center" },
  settingCopy: { flex: 1, alignItems: "flex-end" },
  settingTitle: { color: COLORS.ink, fontSize: 13, fontWeight: "700", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  settingSub: { color: COLORS.muted, fontSize: 10, marginTop: 2, textAlign: "right", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  settingDivider: { height: 1, backgroundColor: COLORS.line, marginLeft: 3 },
  neighborhoodInput: { minWidth: 76, maxWidth: 103, height: 35, borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.pale, borderRadius: 10, color: COLORS.ink, fontSize: 11, paddingHorizontal: 8, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  switchTrack: { width: 45, height: 26, borderRadius: 14, backgroundColor: "#DED7D0", padding: 3, justifyContent: "center" },
  switchTrackOn: { backgroundColor: COLORS.terracotta },
  switchThumb: { width: 20, height: 20, borderRadius: 11, backgroundColor: COLORS.white, alignSelf: "flex-start" },
  switchThumbOn: { alignSelf: "flex-end" },
  localDataNote: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 6, marginTop: 17 },
  localDataText: { color: COLORS.muted, fontSize: 11, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  modalScrim: { flex: 1, backgroundColor: "rgba(37,29,25,0.43)", justifyContent: "flex-end" },
  modalKeyboard: { maxHeight: "94%", justifyContent: "flex-end" },
  sheet: { maxHeight: "100%", backgroundColor: COLORS.paper, borderTopLeftRadius: 27, borderTopRightRadius: 27, paddingHorizontal: 20, paddingTop: 10 },
  sheetHandle: { alignSelf: "center", width: 37, height: 4, borderRadius: 3, backgroundColor: "#D8CFC6", marginBottom: 14 },
  sheetHeader: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  sheetTitle: { textAlign: "right", color: COLORS.ink, fontSize: 21, fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  sheetSub: { textAlign: "right", color: COLORS.muted, fontSize: 11, marginTop: 2, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  formContent: { paddingBottom: 17 },
  formError: { flexDirection: "row-reverse", alignItems: "center", gap: 6, padding: 10, backgroundColor: "#FBE9E6", borderRadius: 11, marginBottom: 10 },
  formErrorText: { flex: 1, color: COLORS.red, textAlign: "right", fontSize: 11, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  inputLabel: { color: COLORS.ink, textAlign: "right", fontSize: 12, fontWeight: "700", marginTop: 10, marginBottom: 6, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  required: { color: COLORS.terracotta },
  formInput: { minHeight: 45, borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.white, borderRadius: 12, paddingHorizontal: 12, color: COLORS.ink, fontSize: 12, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  multilineInput: { minHeight: 67, paddingTop: 11, textAlignVertical: "top" },
  formCategories: { flexDirection: "row-reverse", gap: 7, paddingVertical: 1 },
  formCategory: { minHeight: 34, borderRadius: 11, paddingHorizontal: 10, justifyContent: "center", backgroundColor: COLORS.pale, borderWidth: 1, borderColor: COLORS.line },
  formCategorySelected: { backgroundColor: "#F5E8DD", borderColor: COLORS.terracotta },
  formCategoryText: { color: COLORS.ink, fontSize: 11, fontWeight: "600", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  formCategoryTextSelected: { color: COLORS.terracotta, fontWeight: "800" },
  modeOptions: { flexDirection: "row-reverse", gap: 9 },
  modeOption: { flex: 1, height: 41, borderRadius: 12, borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.white, flexDirection: "row-reverse", gap: 6, alignItems: "center", justifyContent: "center" },
  modeOptionSelected: { backgroundColor: "#FBF0E8", borderColor: COLORS.terracotta },
  modeOptionText: { color: COLORS.muted, fontSize: 12, fontWeight: "600", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  modeOptionTextSelected: { color: COLORS.terracotta, fontWeight: "800" },
  exchangeHint: { color: COLORS.olive, textAlign: "right", backgroundColor: "#EDF0E8", borderRadius: 9, padding: 9, marginTop: 8, fontSize: 11, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  primaryButton: { minHeight: 48, marginTop: 16, borderRadius: 14, backgroundColor: COLORS.terracotta, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryButtonText: { color: COLORS.white, fontSize: 13, fontWeight: "800", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  disabled: { opacity: 0.55 },
  formFootnote: { color: COLORS.muted, textAlign: "center", fontSize: 10, marginTop: 8, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  authGate: { alignItems: "center", paddingVertical: 19, paddingHorizontal: 9 },
  authGateIcon: { width: 75, height: 75, borderRadius: 25, backgroundColor: "#F6E8DC", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  authGateTitle: { color: COLORS.ink, fontSize: 17, fontWeight: "800", textAlign: "center", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  authGateBody: { color: COLORS.muted, fontSize: 12, lineHeight: 19, textAlign: "center", marginTop: 6, marginBottom: 6, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  notificationSheet: { minHeight: 360, maxHeight: "78%" },
  noticeList: { paddingBottom: 15 },
  noticeRow: { minHeight: 83, flexDirection: "row-reverse", alignItems: "center", gap: 11, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  noticeIcon: { width: 39, height: 39, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#F6E8DC" },
  noticeCopy: { flex: 1, alignItems: "flex-end" },
  noticeTitle: { color: COLORS.ink, fontSize: 13, fontWeight: "800", textAlign: "right", fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  noticeBody: { color: COLORS.muted, fontSize: 11, lineHeight: 17, textAlign: "right", marginTop: 2, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  noticeTime: { color: COLORS.muted, fontSize: 9, marginTop: 5, fontFamily: Platform.select({ web: "Tajawal, sans-serif", default: "Tajawal" }) },
  unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.terracotta },
  noticeEmpty: { flex: 1, minHeight: 235, justifyContent: "center", alignItems: "center" },
});
