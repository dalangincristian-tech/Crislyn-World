const config = window.CRISLYN_SUPABASE;
const crislynSupabase = window.supabase.createClient(config.url, config.anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

let session = null;
let profile = null;
let profiles = [];
let trees = [];
let monitoring = [];
let stories = [];
let treeStories = [];
let treePhotos = [];
let selectedTree = null;
let selectedProfileId = null;
let siteBackgroundSetting = null;
let dashboardHeroSetting = null;
let locationMapActivated = false;
let locationMapGeneration = 0;
let locationMapPendingTreeId = "";
let locationMapController = null;
let dashboardTreeDataError = "";
let dashboardMonitoringDataError = "";
let dashboardFilters = { from: "", to: "", species: "all", contributor: "all", status: "all" };
let toastTimer;
const dashboardStatTransitionTimers = new WeakMap();
const healthStatuses = ["Excellent", "Very Good", "Good", "Fair", "Poor"];
const conditionScoreByStatus = new Map([
  ["Excellent", 90],
  ["Very Good", 75],
  ["Good", 60],
  ["Fair", 40],
  ["Poor", 20]
]);
const weatherEventLabels = new Map([
  ["not_recorded", "Not recorded"],
  ["normal", "Normal weather"],
  ["light_rain", "Light rain"],
  ["heavy_rain", "Heavy rain"],
  ["strong_wind", "Strong wind"],
  ["recovery_after_rain", "Recovery after rainfall"]
]);
const weatherEventColors = new Map([
  ["normal", "#596779"],
  ["light_rain", "#486A91"],
  ["heavy_rain", "#D97757"],
  ["strong_wind", "#8067A9"],
  ["recovery_after_rain", "#2D8065"]
]);
const profileImagePositions = ["50% 50%", "50% 25%", "50% 75%", "25% 50%", "75% 50%"];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3600);
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(String(value).length === 10 ? `${value}T12:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function escapeText(value) {
  const node = document.createElement("div");
  node.textContent = value == null ? "" : String(value);
  return node.innerHTML;
}

function formatReferences(value) {
  return String(value || "").split(/\r?\n/).filter(Boolean).map((line) => {
    return line.split(/(https?:\/\/\S+)/g).map((part) => {
      if (!/^https?:\/\//i.test(part)) return escapeText(part);
      const safeUrl = escapeText(part);
      return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a>`;
    }).join("");
  }).join("<br>");
}

function initials(name) {
  return String(name || "CW").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function isAdmin() {
  return profile?.role === "admin";
}

function healthStatusClass(value) {
  const status = healthStatuses.includes(value) ? value.toLowerCase().replace(/\s+/g, "-") : "unrecorded";
  return `health-${status}`;
}

function healthStatusOptions(value = "") {
  return `<option value="">Select health status</option>${healthStatuses.map((status) => `<option value="${status}" ${status === value ? "selected" : ""}>${status}</option>`).join("")}`;
}

function weatherEventLabel(value) {
  return weatherEventLabels.get(value) || "Unknown weather event";
}

function monitoringObservationText(record, previousRecord) {
  if (!record.is_estimated || !record.weather_is_simulated || record.leaf_count == null) {
    return record.observations || "No notes recorded.";
  }
  if (previousRecord?.leaf_count == null) return "Baseline leaf count.";

  const change = Number(record.leaf_count) - Number(previousRecord.leaf_count);
  if (change > 0) return "Leaf count increased from previous check.";
  if (change < 0) return "Leaf count decreased from previous check.";
  return "Leaf count remained unchanged from previous check.";
}

function weatherEventOptions(value = "not_recorded") {
  return [...weatherEventLabels.entries()].map(([event, label]) => {
    return `<option value="${event}" ${event === value ? "selected" : ""}>${label}</option>`;
  }).join("");
}

function monitoringSaveErrorMessage(error, fallback) {
  const message = error?.message || "";
  if (/weather_event|weather_is_simulated/i.test(message) && /column|schema cache/i.test(message)) {
    return "Monitoring weather fields are missing. Run supabase-monitoring-realistic-samples.sql in the Supabase SQL Editor, then try again.";
  }
  return message || fallback;
}

function treeMonitoringStats(treeId) {
  const records = monitoring
    .filter((record) => record.tree_id === treeId)
    .sort((a, b) => String(a.observation_date || "").localeCompare(String(b.observation_date || "")));
  const leafRecords = records.filter((record) => record.leaf_count != null && Number.isInteger(Number(record.leaf_count)));
  const initialLeafCount = leafRecords.length ? Number(leafRecords[0].leaf_count) : null;
  const latestLeafCount = leafRecords.length ? Number(leafRecords[leafRecords.length - 1].leaf_count) : null;
  return {
    records,
    initialLeafCount,
    latestLeafCount,
    leafChange: initialLeafCount == null || latestLeafCount == null ? null : latestLeafCount - initialLeafCount,
    latestRecord: records.length ? records[records.length - 1] : null
  };
}

function treeMonitoringPreviewMarkup(treeId) {
  const stats = treeId ? treeMonitoringStats(treeId) : { records: [], initialLeafCount: null, latestLeafCount: null, latestRecord: null };
  const latestHealth = stats.latestRecord?.overall_condition || "";
  const healthClass = ["Fair", "Poor"].includes(latestHealth) ? "needs-attention" : latestHealth.toLowerCase().replace(/\s+/g, "-");
  const includesEstimated = stats.records.some((record) => record.is_estimated);
  const leafChange = stats.initialLeafCount == null || stats.latestLeafCount == null
    ? "Not recorded"
    : `${stats.latestLeafCount - stats.initialLeafCount > 0 ? "+" : ""}${stats.latestLeafCount - stats.initialLeafCount} leaves`;
  return `<section class="tree-monitoring-overview" aria-label="Tree monitoring summary">
    <div class="tree-monitoring-overview-heading"><div><span class="profile-editor-overline">Recorded data</span><h4>Monitoring overview</h4></div>${latestHealth ? `<span class="condition-badge ${healthClass}">${escapeText(latestHealth)}</span>` : '<span class="condition-badge">Not recorded</span>'}</div>
    <dl class="tree-monitoring-stats">
      <div><dt>Initial leaves</dt><dd>${escapeText(stats.initialLeafCount ?? "—")}</dd></div>
      <div><dt>Latest leaves</dt><dd>${escapeText(stats.latestLeafCount ?? "—")}</dd></div>
      <div><dt>Latest inspection</dt><dd>${escapeText(stats.latestRecord?.observation_date ? formatDate(stats.latestRecord.observation_date) : "Not recorded")}</dd></div>
      <div><dt>Records</dt><dd>${stats.records.length}</dd></div>
      <div class="tree-monitoring-change"><dt>Recorded change</dt><dd>${escapeText(leafChange)}</dd></div>
    </dl>
    <div class="tree-preview-chart" data-tree-monitoring-chart></div>
    ${includesEstimated ? '<p class="tree-monitoring-disclaimer">Includes estimated/demo observations; verify against field records.</p>' : '<p class="tree-monitoring-disclaimer">Leaf counts are one observation indicator and do not alone determine tree health.</p>'}
    ${treeId ? `<button class="button button-outline tree-monitoring-link" type="button" data-tree-monitoring="${escapeText(treeId)}">View monitoring history</button>` : '<p class="tree-monitoring-disclaimer">Monitoring records will appear here after this tree is registered.</p>'}
  </section>`;
}

function publicUrl(bucket, path) {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  const { data } = crislynSupabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

function projectPhotoUrl(bucket, path) {
  if (!path) return "";
  try {
    const url = new URL(publicUrl(bucket, path), config.url);
    return url.origin === new URL(config.url).origin ? url.href : "";
  } catch (error) {
    console.error("Could not resolve a community photo URL.", error);
    return "";
  }
}

function storageObjectPath(bucket, value) {
  if (!value) return "";
  if (!/^https?:\/\//i.test(value)) return value;
  try {
    const url = new URL(value);
    const marker = `/storage/v1/object/public/${bucket}/`;
    const index = url.pathname.indexOf(marker);
    return index === -1 ? "" : decodeURIComponent(url.pathname.slice(index + marker.length));
  } catch (error) {
    console.error("Could not resolve a stored photo path for cleanup.", error);
    return "";
  }
}

function treePhotoUrl(tree) {
  const photo = treePhotos.find((item) => item.tree_id === tree.id && item.photo_url);
  return projectPhotoUrl("tree-images", photo?.photo_url) || projectPhotoUrl("tree-images", tree.tree_image);
}

function profileRoleLabel(item) {
  return item.community_role?.trim()
    || (item.role === "admin" ? "Community administrator" : trees.some((tree) => tree.planted_by === item.id) ? "Student contributor" : "Community member");
}

function profileImagePosition(value) {
  return profileImagePositions.includes(value) ? value : "50% 50%";
}

function parseTreeCoordinates(value) {
  const input = String(value || "").trim();
  if (!input) return { latitude: null, longitude: null };
  const match = input.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*,\s*|\s+)([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function parseTreeCoordinateFields(latitudeValue, longitudeValue) {
  const latitude = String(latitudeValue || "").trim();
  const longitude = String(longitudeValue || "").trim();
  if (!latitude && !longitude) return { latitude: null, longitude: null };
  if (!latitude || !longitude) return null;
  return parseTreeCoordinates(`${latitude}, ${longitude}`);
}

function normalizeGoogleMapsUrl(value) {
  const input = String(value || "").trim();
  if (!input) return "";
  try {
    const url = new URL(input);
    const host = url.hostname.toLowerCase();
    const isGoogleMapsHost = /(^|\.)google\.(?:com(?:\.[a-z]{2})?|[a-z]{2}|co\.[a-z]{2})$/.test(host)
      || host === "maps.app.goo.gl";
    return url.protocol === "https:" && isGoogleMapsHost ? url.href : null;
  } catch (error) {
    return null;
  }
}

function parseGoogleMapsCoordinates(value) {
  const safeUrl = normalizeGoogleMapsUrl(value);
  if (!safeUrl) return null;
  const url = new URL(safeUrl);
  let decoded = safeUrl;
  try {
    decoded = decodeURIComponent(safeUrl.replace(/\+/g, "%20"));
  } catch (error) {
    decoded = safeUrl;
  }
  const matches = [
    decoded.match(/!3d([+-]?(?:\d+(?:\.\d+)?|\.\d+))!4d([+-]?(?:\d+(?:\.\d+)?|\.\d+))/i),
    decoded.match(/@([+-]?(?:\d+(?:\.\d+)?|\.\d+)),\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))/)
  ];
  const query = url.searchParams.get("query")
    || url.searchParams.get("q")
    || url.searchParams.get("ll")
    || url.searchParams.get("center")
    || url.searchParams.get("destination")
    || url.searchParams.get("origin");
  if (query) matches.push(String(query).match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/));
  for (const match of matches) {
    if (!match) continue;
    const coordinates = parseTreeCoordinates(`${match[1]}, ${match[2]}`);
    if (coordinates?.latitude != null) return coordinates;
  }
  return null;
}

function parsePlantingAddress(value) {
  const parts = { barangay: "", city: "", province: "", country: "", other: "" };
  const labels = {
    barangay: "barangay",
    "city/municipality": "city",
    province: "province",
    country: "country",
    other: "other"
  };
  let recognized = false;
  String(value || "").split(" · ").forEach((part) => {
    const match = part.match(/^([^:]+):\s*(.*)$/);
    const key = match && labels[match[1].trim().toLowerCase()];
    if (!key) return;
    parts[key] = match[2].trim();
    recognized = true;
  });
  if (!recognized && value) parts.other = String(value);
  return parts;
}

function serializePlantingAddress(form) {
  return [
    ["Barangay", form.elements.address_barangay.value],
    ["City/Municipality", form.elements.address_city.value],
    ["Province", form.elements.address_province.value],
    ["Country", form.elements.address_country.value],
    ["Other", form.elements.address_other.value]
  ]
    .map(([label, value]) => [label, value.trim()])
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`)
    .join(" · ") || null;
}

function googleMapsSearchUrl(position, address = "") {
  const query = position ? `${position.lat},${position.lng}` : String(address || "").trim();
  if (!query) return "";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function googleMapsBasemapUrl(position, basemap) {
  if (!position || !["satellite", "terrain"].includes(basemap)) return "";
  const params = new URLSearchParams({
    api: "1",
    map_action: "map",
    center: `${position.lat},${position.lng}`,
    zoom: "17",
    basemap
  });
  return `https://www.google.com/maps/@?${params.toString()}`;
}

function setMediaTarget(target, media, label) {
  const mediaUrl = media?.url || "";
  const isVideo = media?.type === "video";
  const { image, video } = target;
  if (image) {
    image.onload = null;
    image.onerror = null;
    image.classList.remove("ready");
    image.removeAttribute("src");
  }
  if (video) {
    video.onloadeddata = null;
    video.onerror = null;
    video.pause();
    video.classList.remove("ready");
    video.removeAttribute("src");
    video.load();
  }
  if (!mediaUrl) return;
  if (isVideo && video) {
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.onloadeddata = () => video.classList.add("ready");
    video.onerror = (error) => console.error(`Could not load the ${label} video.`, error);
    video.src = mediaUrl;
    video.load();
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const playback = video.play();
      if (playback) playback.catch((error) => console.warn(`${label} video autoplay was blocked.`, error));
    }
  } else if (image) {
    image.onload = () => image.classList.add("ready");
    image.onerror = (error) => console.error(`Could not load the ${label} image.`, error);
    image.src = mediaUrl;
  }
}

function setAtmosphereMedia(media) {
  const mediaUrl = media?.url || "";
  const isVideo = media?.type === "video";
  setMediaTarget({
    image: document.querySelector("#atmosphere-photo"),
    video: document.querySelector("#atmosphere-video")
  }, media, "site background");
  try {
    if (mediaUrl) localStorage.setItem("crislyn-world-canopy-photo", JSON.stringify({ url: mediaUrl, type: isVideo ? "video" : "image" }));
    else localStorage.removeItem("crislyn-world-canopy-photo");
  } catch (error) {
    console.error("Could not save the community background for the sign-in page.", error);
  }
}

function setDashboardHeroPhoto(media) {
  setMediaTarget({ image: document.querySelector("#dashboard-hero-photo"), video: null }, media, "dashboard photo");
}

function communityFallbackPhoto() {
  return [
    ...treePhotos.map((photo) => projectPhotoUrl("tree-images", photo.photo_url)),
    ...trees.map((tree) => projectPhotoUrl("tree-images", tree.tree_image))
  ].find(Boolean) || "";
}

function savedDashboardHeroUrl() {
  if (!dashboardHeroSetting?.media_path) return "";
  if (dashboardHeroSetting.media_type === "video") {
    console.error("The dashboard photo setting contains a video; only image files are supported.");
    return "";
  }
  return projectPhotoUrl("site-media", dashboardHeroSetting.media_path);
}

function applyAtmosphereMedia() {
  const customMediaUrl = siteBackgroundSetting?.media_path
    ? projectPhotoUrl("site-media", siteBackgroundSetting.media_path)
    : "";
  if (customMediaUrl) {
    setAtmosphereMedia({ url: customMediaUrl, type: siteBackgroundSetting.media_type });
    return;
  }
  const communityPhoto = communityFallbackPhoto();
  setAtmosphereMedia(communityPhoto ? { url: communityPhoto, type: "image" } : null);
}

function applyDashboardHeroPhoto() {
  const customPhotoUrl = savedDashboardHeroUrl();
  const photoUrl = customPhotoUrl || communityFallbackPhoto();
  setDashboardHeroPhoto(photoUrl ? { url: photoUrl, type: "image" } : null);
}

function renderSiteBackgroundPreview() {
  const preview = document.querySelector("#site-background-preview");
  const status = document.querySelector("#site-background-status");
  const clearButton = document.querySelector("#clear-site-background");
  if (!preview || !status || !clearButton) return;
  preview.replaceChildren();
  const url = siteBackgroundSetting?.media_path ? projectPhotoUrl("site-media", siteBackgroundSetting.media_path) : "";
  if (!url) {
    preview.textContent = "Using the latest tree photo or the canopy background.";
    status.textContent = "No custom background is saved.";
    clearButton.disabled = true;
    return;
  }
  if (siteBackgroundSetting.media_type === "video") {
    const video = document.createElement("video");
    video.src = url;
    video.controls = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    preview.append(video);
    status.textContent = "Current background: video.";
  } else {
    const image = document.createElement("img");
    image.src = url;
    image.alt = "Current website background";
    preview.append(image);
    status.textContent = "Current background: image.";
  }
  clearButton.disabled = false;
}

function renderDashboardHeroPreview() {
  const preview = document.querySelector("#dashboard-hero-preview");
  const status = document.querySelector("#dashboard-hero-status");
  const clearButton = document.querySelector("#clear-dashboard-hero");
  if (!preview || !status || !clearButton) return;
  preview.replaceChildren();
  const customPhotoUrl = savedDashboardHeroUrl();
  const url = customPhotoUrl || communityFallbackPhoto();
  if (url) {
    const image = document.createElement("img");
    image.src = url;
    image.alt = customPhotoUrl ? "Current dashboard photo" : "Current fallback tree photo";
    preview.append(image);
  } else {
    preview.textContent = "No dashboard photo is available yet.";
  }
  status.textContent = customPhotoUrl
    ? "A custom dashboard photo is saved."
    : "Using the latest available tree photo until a custom one is saved.";
  clearButton.disabled = !dashboardHeroSetting?.media_path;
}

function bindSiteMediaFilePreview(formSelector, previewSelector, statusSelector, renderSavedPreview, validateFile) {
  const form = document.querySelector(formSelector);
  const preview = document.querySelector(previewSelector);
  const status = document.querySelector(statusSelector);
  const input = form?.elements.media;
  if (!form || !preview || !status || !input) return;
  let objectUrl = "";
  const clearObjectUrl = () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  };
  input.addEventListener("change", () => {
    clearObjectUrl();
    const file = input.files[0];
    if (!file) {
      renderSavedPreview();
      return;
    }
    try {
      validateFile(file);
    } catch (error) {
      renderSavedPreview();
      status.textContent = error.message;
      return;
    }
    objectUrl = URL.createObjectURL(file);
    preview.replaceChildren();
    if (file.type.startsWith("video/")) {
      const video = document.createElement("video");
      video.src = objectUrl;
      video.controls = true;
      video.muted = true;
      video.playsInline = true;
      video.preload = "metadata";
      preview.append(video);
    } else {
      const image = document.createElement("img");
      image.src = objectUrl;
      image.alt = "Selected media preview";
      preview.append(image);
    }
    status.textContent = `${file.name} selected. Save to publish this change.`;
  });
  form.addEventListener("reset", () => {
    clearObjectUrl();
    setTimeout(renderSavedPreview, 0);
  });
}

async function loadSiteBackground() {
  const { data, error } = await crislynSupabase
    .from("site_settings")
    .select("media_path,media_type")
    .eq("setting_key", "background")
    .maybeSingle();
  if (error) {
    console.error("Could not load the site background setting.", error);
    siteBackgroundSetting = null;
    renderSiteBackgroundPreview();
    document.querySelector("#site-background-status").textContent = "Background settings need setup. Run supabase-site-background.sql in Supabase.";
    applyAtmosphereMedia();
    return;
  }
  siteBackgroundSetting = data;
  renderSiteBackgroundPreview();
  applyAtmosphereMedia();
}

async function loadDashboardHeroPhoto() {
  const { data, error } = await crislynSupabase
    .from("site_settings")
    .select("media_path,media_type")
    .eq("setting_key", "dashboard_hero")
    .maybeSingle();
  if (error) {
    console.error("Could not load the dashboard photo setting.", error);
    dashboardHeroSetting = null;
    renderDashboardHeroPreview();
    const status = document.querySelector("#dashboard-hero-status");
    if (status) status.textContent = "Dashboard photo settings need setup. Run supabase-site-background.sql in Supabase.";
    applyDashboardHeroPhoto();
    return;
  }
  dashboardHeroSetting = data;
  renderDashboardHeroPreview();
  applyDashboardHeroPhoto();
}

async function loadAuth() {
  const { data: { session: currentSession }, error } = await crislynSupabase.auth.getSession();
  if (error) console.error(error);
  session = currentSession;
  if (session) {
    const { data, error: profileError } = await crislynSupabase.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
    if (profileError) console.error(profileError);
    profile = data;
  } else {
    profile = null;
  }
  updateAuthUI();
}

function updateAuthUI() {
  const authenticated = Boolean(session);
  document.querySelector("#top-auth").classList.toggle("hidden", authenticated);
  document.querySelector("#auth-link").href = authenticated ? "#logout" : "login.html";
  document.querySelector("#auth-link-label").textContent = authenticated ? "Log out" : "Log in";
  document.querySelector("#sidebar-user").textContent = profile?.full_name || (authenticated ? session.user.email : "Guest visitor");
  document.querySelector("#sidebar-role").textContent = profile?.role || (authenticated ? "Community member" : "Public access");
  const avatar = document.querySelector("#sidebar-avatar");
  avatar.textContent = initials(profile?.full_name || session?.user?.email);
  if (profile?.profile_picture) {
    const picture = projectPhotoUrl("profile-pictures", profile.profile_picture);
    avatar.style.backgroundImage = picture ? `url("${picture}")` : "";
    if (!picture) avatar.textContent = initials(profile?.full_name || session?.user?.email);
    else avatar.textContent = "";
  } else {
    avatar.style.backgroundImage = "";
  }
  document.querySelector("#dashboard-greeting").textContent = profile ? `Welcome, ${profile.full_name}` : "Crislyn World community";
  document.querySelectorAll(".requires-auth").forEach((button) => button.classList.toggle("hidden", !authenticated));
  document.querySelectorAll(".admin-only").forEach((button) => button.classList.toggle("hidden", !profile || profile.role !== "admin"));
  document.querySelectorAll(".admin-profile-edit").forEach((button) => button.classList.toggle("hidden", !profile || profile.role !== "admin"));
}

async function loadData() {
  const [profilesResult, treesResult, monitoringResult, storiesResult, treeStoriesResult, treePhotosResult] = await Promise.all([
    crislynSupabase.from("profiles").select("*").order("created_at", { ascending: false }),
    crislynSupabase.from("trees").select("*, planted_by_profile:profiles!trees_planted_by_fkey(full_name)").order("tree_number"),
    crislynSupabase.from("monitoring_logs").select("*, tree:trees(tree_number,common_name), recorder:profiles(full_name)").order("observation_date", { ascending: true }),
    crislynSupabase.from("stories").select("*, author:profiles(full_name,profile_picture,role)").order("created_at", { ascending: false }),
    crislynSupabase.from("tree_stories").select("*, author:profiles(full_name,profile_picture), tree:trees(tree_number,common_name)").order("created_at"),
    crislynSupabase.from("tree_photos").select("*").order("created_at", { ascending: false })
  ]);

  profiles = profilesResult.error ? [] : profilesResult.data || [];
  trees = treesResult.error ? [] : treesResult.data || [];
  monitoring = monitoringResult.error ? [] : monitoringResult.data || [];
  stories = storiesResult.error ? [] : storiesResult.data || [];
  treeStories = treeStoriesResult.error ? [] : treeStoriesResult.data || [];
  treePhotos = treePhotosResult.error ? [] : treePhotosResult.data || [];
  const dataErrors = [profilesResult, treesResult, monitoringResult, storiesResult, treeStoriesResult, treePhotosResult]
    .filter((result) => result.error)
    .map((result) => result.error);
  dashboardTreeDataError = treesResult.error?.message || "";
  dashboardMonitoringDataError = monitoringResult.error?.message || "";
  if (dataErrors.length) {
    dataErrors.forEach((error) => console.error("Could not load community records.", error));
    document.querySelector("#connection-status").textContent = "Some community information could not be loaded. Please try again.";
  } else {
    document.querySelector("#connection-status").textContent = "Your community information is up to date.";
  }

  if (selectedTree) selectedTree = trees.find((tree) => tree.id === selectedTree.id) || trees[0] || null;
  else if (trees.length) selectedTree = trees[0];
  applyAtmosphereMedia();
  applyDashboardHeroPhoto();
  renderAll();
}

function renderAll() {
  renderTreeNavigation();
  renderProfiles();
  if (selectedProfileId) renderProfileDetail(profiles.find((item) => item.id === selectedProfileId));
  renderTrees();
  renderMonitoring();
  renderStories();
  renderDashboard();
  renderWhyStories();
  renderLocation();
  renderScience();
}

function renderStats() {
  const data = dashboardAnalyticsData();
  const speciesCount = new Set(data.trees.map(dashboardSpeciesKey).filter(Boolean)).size;
  const contributorCount = new Set(data.trees.map((tree) => tree.planted_by).filter(Boolean)).size;
  const monitoredTreeCount = new Set(data.monitoring.map((record) => record.tree_id)).size;
  const latestRecord = latestMonitoringRecord(data.monitoring);
  const estimatedCount = data.monitoring.filter((record) => record.is_estimated).length;
  const values = [
    ["#stat-trees", dashboardTreeDataError ? "—" : data.trees.length],
    ["#stat-members", dashboardTreeDataError ? "—" : contributorCount],
    ["#stat-species", dashboardTreeDataError ? "—" : speciesCount],
    ["#stat-monitoring", dashboardMonitoringDataError || dashboardTreeDataError ? "—" : data.monitoring.length],
    ["#stat-monitored-trees", dashboardMonitoringDataError || dashboardTreeDataError ? "—" : monitoredTreeCount],
    ["#stat-latest-date", dashboardMonitoringDataError || dashboardTreeDataError ? "—" : formatDate(latestRecord?.observation_date)]
  ];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  values.forEach(([selector, value]) => {
    const target = document.querySelector(selector);
    if (!target) return;
    const nextText = String(value);
    const changed = target.textContent !== nextText;
    const previousTimer = dashboardStatTransitionTimers.get(target);
    if (previousTimer) clearTimeout(previousTimer);
    target.textContent = nextText;
    target.classList.remove("stat-number-changed");
    dashboardStatTransitionTimers.delete(target);
    if (!changed || reducedMotion || typeof value !== "number") return;
    void target.offsetWidth;
    target.classList.add("stat-number-changed");
    const timer = setTimeout(() => {
      target.classList.remove("stat-number-changed");
      dashboardStatTransitionTimers.delete(target);
    }, 360);
    dashboardStatTransitionTimers.set(target, timer);
  });
  const monitoringNote = document.querySelector("#stat-monitoring-note");
  if (monitoringNote) {
    monitoringNote.textContent = dashboardMonitoringDataError || dashboardTreeDataError
      ? "Monitoring data unavailable"
      : dashboardFilters.status === "verified"
        ? "Verified observations only"
        : dashboardFilters.status === "sample"
          ? "Estimated/sample observations"
          : `${estimatedCount} estimated/sample ${estimatedCount === 1 ? "record" : "records"} included`;
  }
}

function renderTreeNavigation() {
  const container = document.querySelector("#tree-nav");
  container.replaceChildren();
  document.querySelector("#tree-count").textContent = String(trees.length).padStart(2, "0");
  if (!trees.length) return;
  trees.forEach((tree) => {
    const link = element("a", "nav-link tree-link");
    link.href = `#tree`;
    link.dataset.treeId = tree.id;
    link.dataset.section = "tree";
    link.innerHTML = `<svg><use href="#i-leaf"/></svg><span>${escapeText(tree.tree_number || "Tree")}</span>`;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      selectedTree = tree;
      renderTrees();
      renderMonitoring();
      renderDashboard();
      renderScience();
      renderLocation();
      renderWhyStories();
      activateSection("tree");
    });
    container.append(link);
  });
}

function renderProfiles() {
  const grid = document.querySelector("#profiles-grid");
  grid.replaceChildren();
  const activeProfiles = profiles.filter((item) => !item.is_archived);
  const archivedProfiles = profiles.filter((item) => item.is_archived);
  if (!activeProfiles.length) grid.append(element("div", "empty-state", "No community profiles are currently listed."));
  activeProfiles.forEach((item) => {
    const card = element("article", "panel profile-card searchable");
    const picture = projectPhotoUrl("profile-pictures", item.profile_picture);
    const coverPhoto = projectPhotoUrl("profile-covers", item.cover_photo);
    const canArchive = isAdmin() && item.role !== "admin" && item.id !== session?.user?.id;
    card.innerHTML = `
      <div class="profile-cover">${coverPhoto ? `<img class="profile-cover-photo" src="${escapeText(coverPhoto)}" alt="" style="object-position:${profileImagePosition(item.cover_position)}">` : '<div class="profile-cover-placeholder" aria-hidden="true"></div>'}</div>
      <div class="profile-body">
        ${picture ? `<img class="profile-avatar" src="${escapeText(picture)}" alt="Profile photograph of ${escapeText(item.full_name)}" style="object-position:${profileImagePosition(item.profile_picture_position)}">` : `<div class="profile-avatar avatar-placeholder">${escapeText(initials(item.full_name))}</div>`}
        <h2>${escapeText(item.full_name || "Community member")}</h2>
        <p class="profile-role">${escapeText(profileRoleLabel(item))}</p>
        <p class="profile-bio">${escapeText(item.bio || "No biography provided.")}</p>
        <div class="profile-detail"><span>Interests</span><strong>${escapeText(item.tree_interests || "Not specified")}</strong></div>
        <div class="profile-detail"><span>Location</span><strong>${escapeText(item.location || "Not specified")}</strong></div>
        <div class="profile-actions"><button class="button button-outline profile-view" type="button" data-profile-id="${item.id}">View profile</button><button class="button button-outline admin-profile-edit ${isAdmin() ? "" : "hidden"}" type="button" data-edit-profile="${item.id}">Edit profile</button>${canArchive ? `<button class="button button-outline admin-profile-archive" type="button" data-archive-profile="${item.id}">Archive profile</button>` : ""}</div>
      </div>`;
    grid.append(card);
  });
  if (isAdmin() && archivedProfiles.length) {
    const archivedSection = element("section", "archived-profiles");
    archivedSection.innerHTML = '<div class="archived-profiles-heading"><h2>Archived profiles</h2><p>These profiles are hidden from the public list. Their linked tree and monitoring records remain saved.</p></div>';
    archivedProfiles.forEach((item) => {
      const row = element("div", "archived-profile-row");
      row.innerHTML = `<div><strong>${escapeText(item.full_name || "Community member")}</strong><span>Archived profile</span></div><div class="archived-profile-actions"><button class="button button-outline admin-profile-edit" type="button" data-edit-profile="${item.id}">Edit</button><button class="button button-primary" type="button" data-restore-profile="${item.id}">Restore profile</button></div>`;
      archivedSection.append(row);
    });
    grid.append(archivedSection);
  }
}

function showProfile(item, options = {}) {
  if (!item || (item.is_archived && !isAdmin())) return;
  selectedProfileId = item.id;
  renderProfileDetail(item);
  activateSection("profile-detail", { hash: `#profile/${encodeURIComponent(item.id)}`, replace: options.replace });
}

function renderProfileDetail(item) {
  const content = document.querySelector("#profile-detail-content");
  if (!content) return;
  if (!item || (item.is_archived && !isAdmin())) {
    content.innerHTML = '<div class="empty-state">This community profile is not available.</div>';
    return;
  }
  const picture = projectPhotoUrl("profile-pictures", item.profile_picture);
  const coverPhoto = projectPhotoUrl("profile-covers", item.cover_photo);
  const contributedTrees = trees.filter((tree) => tree.planted_by === item.id);
  const authoredStories = stories.filter((story) => story.profile_id === item.id);
  const canEdit = isAdmin() || item.id === session?.user?.id;
  const treeContent = contributedTrees.length ? contributedTrees.map((tree) => {
    const image = treePhotoUrl(tree);
    const story = treeStories.find((entry) => entry.tree_id === tree.id);
    const records = monitoring.filter((record) => record.tree_id === tree.id)
      .sort((a, b) => String(b.observation_date || "").localeCompare(String(a.observation_date || "")));
    const photos = treePhotos.filter((photo) => photo.tree_id === tree.id && photo.photo_url)
      .map((photo) => projectPhotoUrl("tree-images", photo.photo_url)).filter(Boolean);
    return `<article class="profile-contribution searchable">
      ${image ? `<img class="profile-contribution-cover" src="${escapeText(image)}" alt="Photograph of ${escapeText(tree.common_name || "contributed tree")}">` : ""}
      <div class="profile-contribution-content">
        <p class="profile-contribution-number">${escapeText(tree.tree_number || "Tree contribution")}</p>
        <h3>${escapeText(tree.common_name || "Tree name not recorded")}</h3>
        <p class="profile-scientific-name"><em>${escapeText(tree.scientific_name || "Scientific name not recorded")}</em></p>
        <p>${escapeText(tree.description || "No contribution description has been added.")}</p>
        ${story?.content ? `<div class="profile-contribution-story"><h4>Why this tree was chosen</h4><p>${escapeText(story.content)}</p></div>` : ""}
        ${photos.length ? `<div class="profile-photo-gallery" aria-label="Tree photographs">${photos.map((url) => `<img src="${escapeText(url)}" alt="Tree contribution photograph" loading="lazy">`).join("")}</div>` : ""}
        ${records.length ? `<div class="profile-monitoring"><h4>Monitoring history</h4><div class="profile-monitoring-scroll"><table><thead><tr><th>Date</th><th>Leaves</th><th>Recorded health</th><th>Observation</th></tr></thead><tbody>${records.map((record, index) => `<tr><td>${escapeText(formatDate(record.observation_date))}</td><td>${record.leaf_count == null ? "—" : escapeText(record.leaf_count)}</td><td>${escapeText(record.overall_condition || "Not recorded")}</td><td>${escapeText(monitoringObservationText(record, records[index + 1]))}</td></tr>`).join("")}</tbody></table></div></div>` : '<p class="profile-no-records">No monitoring records have been added for this tree.</p>'}
      </div>
    </article>`;
  }).join("") : '<div class="empty-state">No tree contributions are linked to this profile yet.</div>';
  const storyContent = authoredStories.length ? authoredStories.map((story) => `<article class="profile-activity searchable"><h3>${escapeText(story.title || "Community story")}</h3><p class="profile-activity-date">${escapeText(formatDate(story.created_at))}</p><p>${escapeText(story.content || "")}</p>${story.image_url ? `<img src="${escapeText(projectPhotoUrl("story-images", story.image_url))}" alt="Photo for ${escapeText(story.title || "community story")}" loading="lazy">` : ""}</article>`).join("") : '<div class="empty-state">No community stories have been shared by this contributor.</div>';
  content.innerHTML = `
    <div id="profile-detail-form-wrap"></div>
    <header class="profile-detail-header">
      <div class="profile-detail-cover">${coverPhoto ? `<img src="${escapeText(coverPhoto)}" alt="" style="object-position:${profileImagePosition(item.cover_position)}">` : '<div class="profile-cover-placeholder" aria-hidden="true"></div>'}</div>
      <div class="profile-detail-identity">
        ${picture ? `<img class="profile-detail-avatar" src="${escapeText(picture)}" alt="Profile photograph of ${escapeText(item.full_name)}" style="object-position:${profileImagePosition(item.profile_picture_position)}">` : `<div class="profile-detail-avatar avatar-placeholder">${escapeText(initials(item.full_name))}</div>`}
        <div class="profile-detail-title"><p class="profile-role">${escapeText(profileRoleLabel(item))}</p><h1>${escapeText(item.full_name || "Community member")}</h1><p>${escapeText(item.location || "Location not shared")}</p></div>
        ${canEdit ? `<button class="button button-primary profile-detail-edit" type="button" data-edit-profile="${item.id}">Edit profile</button>` : ""}
      </div>
    </header>
    <div class="profile-detail-columns">
      <section class="panel profile-about searchable"><h2>About</h2><p>${escapeText(item.bio || "No biography provided.")}</p><dl>
        <div><dt>Interests</dt><dd>${escapeText(item.tree_interests || "Not specified")}</dd></div>
        <div><dt>Location</dt><dd>${escapeText(item.location || "Not specified")}</dd></div>
        <div><dt>Community role</dt><dd>${escapeText(profileRoleLabel(item))}</dd></div>
      </dl>${item.participation_reason ? `<div class="profile-participation"><h3>Why I participate</h3><p>${escapeText(item.participation_reason)}</p></div>` : ""}</section>
      <section class="profile-activity-section"><div class="section-title-row"><div><h2>Tree contributions</h2><p class="heading-copy">Trees linked to this contributor and their recorded observations.</p></div></div><div class="profile-contributions">${treeContent}</div></section>
      <section class="profile-activity-section"><div class="section-title-row"><div><h2>Community stories</h2></div></div><div class="profile-stories">${storyContent}</div></section>
    </div>`;
}

function renderTrees() {
  const container = document.querySelector("#tree-detail");
  const heading = document.querySelector("#selected-tree-heading");
  container.replaceChildren();
  if (!selectedTree) {
    heading.textContent = "Trees";
    container.append(element("div", "empty-state", "No tree records available."));
    return;
  }
  heading.textContent = selectedTree.tree_number || "Registered Tree";
  const image = projectPhotoUrl("tree-images", selectedTree.tree_image) || treePhotoUrl(selectedTree);
  const coverImage = projectPhotoUrl("tree-images", selectedTree.cover_image) || image;
  const treeStory = treeStories.find((story) => story.tree_id === selectedTree.id);
  const photos = treePhotos
    .filter((photo) => photo.tree_id === selectedTree.id)
    .map((photo) => ({ ...photo, publicUrl: projectPhotoUrl("tree-images", photo.photo_url) }))
    .filter((photo) => photo.publicUrl);
  const monitorStats = treeMonitoringStats(selectedTree.id);
  const latestCondition = monitorStats.latestRecord?.overall_condition;
  const plantingDetailsRecorded = Boolean(selectedTree.date_planted || selectedTree.planting_location || selectedTree.planting_description);
  const facts = [
    ["Tree ID", selectedTree.tree_number || "Not recorded"],
    ["Contributor", selectedTree.planted_by_profile?.full_name || "Not recorded"],
    ["Planting information", plantingDetailsRecorded ? "Details recorded" : "Not recorded"],
    ["Planting date", selectedTree.date_planted ? formatDate(selectedTree.date_planted) : "Not recorded"],
    ["Planting location", selectedTree.planting_location || "Not recorded"],
    ["Family", selectedTree.family || "Not recorded"],
    ["Category", selectedTree.tree_category || "Not recorded"],
    ["Classification", selectedTree.tree_classification || "Not recorded"],
    ["Origin status", selectedTree.origin_status || "Not recorded"],
    ["Botanical characteristics", selectedTree.botanical_characteristics || "Not recorded"],
    ["Leaf characteristics", selectedTree.leaf_characteristics || "Not recorded"],
    ["Growth requirements", selectedTree.growth_requirements || "Not recorded"],
    ["Environmental benefits", selectedTree.environmental_benefits || "Not recorded"],
    ["Ecological importance", selectedTree.ecological_importance || "Not recorded"],
    ["Community benefits", selectedTree.community_benefits || "Not recorded"],
    ["Biodiversity", selectedTree.biodiversity || "Not recorded"],
    ["Sustainability", selectedTree.sustainability || "Not recorded"],
    ["SDG alignment", selectedTree.sdg_alignment || "Not recorded"]
  ];
  container.innerHTML = `
    <header class="tree-detail-hero">
      <div class="tree-detail-image">${coverImage ? `<img src="${escapeText(coverImage)}" alt="Cover photograph of ${escapeText(selectedTree.common_name || "tree")}" style="object-position:${profileImagePosition(selectedTree.cover_image_position)}">` : '<div class="tree-cover-placeholder" aria-hidden="true"></div>'}</div>
      <div class="tree-detail-identity">
        <div class="tree-detail-avatar">${image ? `<img src="${escapeText(image)}" alt="Photograph of ${escapeText(selectedTree.common_name || "tree")}" style="object-position:${profileImagePosition(selectedTree.tree_image_position)}">` : '<svg><use href="#i-leaf"/></svg>'}</div>
        <div class="tree-detail-heading-copy"><span class="tree-status-badge">${latestCondition ? `Latest recorded condition: ${escapeText(latestCondition)}` : "No recorded health status"}</span><h2>${escapeText(selectedTree.common_name || "Unnamed tree")}</h2><p><em>${escapeText(selectedTree.scientific_name || "Scientific name not recorded")}</em></p><small>${plantingDetailsRecorded ? "Planting details recorded" : "Planting details not recorded"}</small></div>
        <span class="tree-id">Tree ID<strong>${escapeText(selectedTree.tree_number || "—")}</strong></span>
      </div>
    </header>
    <div class="tree-detail-content">
      <p class="lead-copy">${escapeText(selectedTree.description || "No description has been added.")}</p>
      ${selectedTree.planting_description ? `<section class="tree-public-section"><h3>Planting information</h3><p>${escapeText(selectedTree.planting_description)}</p></section>` : ""}
      <dl class="tree-facts">${facts.map(([label, value]) => `<div><dt>${escapeText(label)}</dt><dd>${escapeText(value)}</dd></div>`).join("")}</dl>
      ${selectedTree.science_references ? `<section class="tree-public-section"><h3>Scientific references</h3>${formatReferences(selectedTree.science_references)}</section>` : ""}
      ${treeStory ? `<div class="tree-story-quote"><p class="eyebrow">Why I chose this tree</p><p>${escapeText(treeStory.content)}</p></div>` : ""}
      ${photos.length || isAdmin() ? `<div class="tree-photo-gallery"><h3>Tree photographs</h3>${photos.map((photo) => `<figure><img src="${escapeText(photo.publicUrl)}" alt="${escapeText(photo.caption || `${selectedTree.common_name || "Tree"} photograph`)}"><figcaption><span>${escapeText(photo.caption || "Community tree photograph")}</span><time>${escapeText(formatDate(photo.created_at))}</time>${isAdmin() ? `<button class="table-delete" type="button" data-delete-tree-photo="${escapeText(photo.id)}" aria-label="Remove ${escapeText(photo.caption || "tree photo")}">Remove</button>` : ""}</figcaption></figure>`).join("")}${isAdmin() && !photos.length ? `<p>No photos yet. Add photos from Edit tree information.</p>` : ""}</div>` : ""}
      ${treeMonitoringPreviewMarkup(selectedTree.id)}
      ${isAdmin() ? `<button class="button button-outline admin-only" id="edit-tree" type="button" data-tree-edit="${selectedTree.id}">Edit tree information</button>` : ""}
    </div>`;
  const monitoringChart = container.querySelector("[data-tree-monitoring-chart]");
  if (monitoringChart) drawLeafChart(monitoringChart, monitorStats.records);
}

function drawLeafChart(container, records) {
  const measuredRecords = records
    .filter((record) => record.leaf_count != null && Number.isInteger(Number(record.leaf_count)))
    .sort((a, b) => String(a.observation_date || "").localeCompare(String(b.observation_date || "")));
  if (!measuredRecords.length) {
    container.innerHTML = '<div class="empty-state">No leaf counts have been recorded for this tree.</div>';
    return;
  }
  const width = 760;
  const height = 270;
  const left = 54;
  const right = 18;
  const top = 20;
  const bottom = 54;
  const values = measuredRecords.map((record) => Number(record.leaf_count));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const padding = Math.max(1, Math.ceil((max - min) * .1));
  const chartMin = Math.max(0, min - padding);
  const chartMax = max + padding;
  const range = Math.max(chartMax - chartMin, 1);
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const points = measuredRecords.map((record, index) => ({
    x: measuredRecords.length === 1 ? left + plotWidth / 2 : left + index * (plotWidth / (measuredRecords.length - 1)),
    y: top + plotHeight - ((Number(record.leaf_count) - chartMin) / range) * plotHeight,
    record
  }));
  const path = points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ");
  const grid = Array.from({ length: 5 }, (_, index) => {
    const y = top + index * (plotHeight / 4);
    const value = Math.round(chartMax - index * (range / 4));
    return `<line class="chart-grid" x1="${left}" y1="${y}" x2="${width - right}" y2="${y}"/><text class="chart-y-label" x="${left - 10}" y="${y + 4}" text-anchor="end">${value}</text>`;
  }).join("");
  const dateLabels = points.map((point) => {
    const date = new Date(`${point.record.observation_date}T12:00:00`);
    const label = Number.isNaN(date.getTime()) ? point.record.observation_date : new Intl.DateTimeFormat("en", { day: "2-digit", month: "short" }).format(date);
    return `<text class="chart-label" x="${point.x}" y="${height - 18}" text-anchor="middle">${escapeText(label)}</text>`;
  }).join("");
  container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Recorded leaf count over time"><title>Recorded leaf count over time</title>${grid}<text class="chart-axis-label" transform="translate(14 ${top + plotHeight / 2}) rotate(-90)">Leaves</text><path class="chart-line" d="${path}"/>${points.map((point) => `<circle class="chart-point" cx="${point.x}" cy="${point.y}" r="4" tabindex="0" aria-label="${escapeText(formatDate(point.record.observation_date))}: ${escapeText(point.record.leaf_count)} leaves"><title>${escapeText(formatDate(point.record.observation_date))}: ${escapeText(point.record.leaf_count)} leaves</title></circle>`).join("")}${dateLabels}</svg>`;
}

function monitoringAnalyticsMarkup() {
  const monitoredTreeIds = new Set(monitoring.map((record) => record.tree_id));
  const latestRecord = monitoring.reduce((latest, record) => {
    return !latest || String(record.observation_date || "") > String(latest.observation_date || "") ? record : latest;
  }, null);
  const treeStats = trees.map((tree) => {
    const stats = treeMonitoringStats(tree.id);
    const change = stats.leafChange == null ? "Not recorded" : `${stats.leafChange > 0 ? "+" : ""}${stats.leafChange} leaves`;
    return `<article class="monitoring-metric tree-leaf-metric"><span>${escapeText(tree.common_name || tree.tree_number || "Tree")}</span><strong>${escapeText(stats.initialLeafCount ?? "—")} → ${escapeText(stats.latestLeafCount ?? "—")}</strong><small>Initial to latest recorded leaf count: ${escapeText(change)}</small></article>`;
  }).join("");
  const estimatedCount = monitoring.filter((record) => record.is_estimated).length;
  return `<article class="monitoring-metric"><span>Total monitored trees</span><strong>${monitoredTreeIds.size}</strong></article><article class="monitoring-metric"><span>Total monitoring records</span><strong>${monitoring.length}</strong></article><article class="monitoring-metric"><span>Latest inspection</span><strong>${escapeText(formatDate(latestRecord?.observation_date))}</strong></article><article class="monitoring-metric"><span>Estimated sample records</span><strong>${estimatedCount}</strong></article>${treeStats}`;
}

function renderMonitoring() {
  const analytics = monitoringAnalyticsMarkup();
  document.querySelector("#monitoring-analytics").innerHTML = analytics;
  const history = document.querySelector("#monitoring-history");
  history.replaceChildren();

  if (!trees.length) {
    history.append(element("div", "empty-state", "No tree records are available for monitoring."));
  }

  trees.forEach((tree) => {
    const stats = treeMonitoringStats(tree.id);
    const contributor = tree.planted_by_profile?.full_name || profiles.find((item) => item.id === tree.planted_by)?.full_name || "Contributor not recorded";
    const image = treePhotoUrl(tree);
    const latestStatus = stats.latestRecord?.overall_condition || "";
    const card = element("article", "panel monitoring-history-card searchable");
    card.innerHTML = `
      <header class="monitoring-tree-heading">
        ${image ? `<img src="${escapeText(image)}" alt="${escapeText(tree.common_name || "Tree")} photograph">` : `<div class="monitoring-tree-placeholder">${escapeText(initials(tree.common_name || tree.tree_number))}</div>`}
        <div><h2>${escapeText(tree.common_name || tree.tree_number || "Tree")}</h2><p>Contributor: ${escapeText(contributor)}</p><p><em>${escapeText(tree.scientific_name || "Scientific name not recorded")}</em></p><p>Current recorded health status: <span class="health-badge ${healthStatusClass(latestStatus)}">${escapeText(latestStatus || "Not recorded")}</span></p></div>
      </header>
      <dl class="monitoring-tree-facts">
        <div><dt>Initial leaf count</dt><dd>${escapeText(stats.initialLeafCount ?? "Not recorded")}</dd></div>
        <div><dt>Latest leaf count</dt><dd>${escapeText(stats.latestLeafCount ?? "Not recorded")}</dd></div>
        <div><dt>Latest inspection</dt><dd>${escapeText(formatDate(stats.latestRecord?.observation_date))}</dd></div>
        <div><dt>Change since first recorded count</dt><dd>${stats.leafChange == null ? "Not recorded" : `${stats.leafChange > 0 ? "+" : ""}${escapeText(stats.leafChange)} leaves`}</dd></div>
      </dl>
      <div class="leaf-chart"></div>
      <h3>Inspection history</h3>
      <div class="table-scroll"><table><thead><tr><th>Date</th><th>Leaf Count</th><th>Health</th><th>Weather</th><th>Notes</th>${isAdmin() && session ? "<th>Actions</th>" : ""}</tr></thead><tbody></tbody></table></div>`;
    drawLeafChart(card.querySelector(".leaf-chart"), stats.records);
    const tbody = card.querySelector("tbody");
    const canManage = isAdmin() && session;
    if (!stats.records.length) {
      const emptyRow = document.createElement("tr");
      emptyRow.innerHTML = `<td colspan="${canManage ? 6 : 5}">No inspections have been recorded for this tree.</td>`;
      tbody.append(emptyRow);
    }
    stats.records.forEach((record, index) => {
      const row = document.createElement("tr");
      const photo = projectPhotoUrl("monitoring-photos", record.photo_url);
      const observation = monitoringObservationText(record, stats.records[index - 1]);
      row.innerHTML = `<td>${escapeText(formatDate(record.observation_date))}</td><td>${escapeText(record.leaf_count ?? "Not recorded")}</td><td><span class="health-badge ${healthStatusClass(record.overall_condition)}">${escapeText(record.overall_condition || "Not recorded")}</span>${record.leaf_condition ? `<small class="visible-condition">${escapeText(record.leaf_condition)}</small>` : ""}</td><td>${escapeText(weatherEventLabel(record.weather_event || "not_recorded"))}</td><td>${escapeText(observation)}${photo ? `<a class="monitoring-photo-link" href="${escapeText(photo)}" target="_blank" rel="noopener noreferrer"><img class="monitoring-photo-thumb" src="${escapeText(photo)}" alt="Photo for ${escapeText(formatDate(record.observation_date))} inspection">Open</a>` : ""}</td>`;
      if (canManage) {
        const actions = row.insertCell();
        actions.className = "monitoring-actions-cell";
        const actionGroup = element("div", "monitoring-actions");
        const edit = element("button", "table-edit", "Edit");
        edit.type = "button";
        edit.dataset.editMonitoring = record.id;
        const remove = element("button", "table-delete", "Delete");
        remove.type = "button";
        remove.dataset.deleteMonitoring = record.id;
        actionGroup.append(edit, remove);
        actions.append(actionGroup);
      }
      tbody.append(row);
    });
    if (!stats.records.length && isAdmin() && session) {
      const addFirst = element("button", "button button-outline monitoring-add-first", "Add first inspection");
      addFirst.type = "button";
      addFirst.dataset.addTreeMonitoring = tree.id;
      card.insertBefore(addFirst, card.querySelector(".leaf-chart"));
    }
    history.append(card);
  });

  const selectedRecords = selectedTree ? treeMonitoringStats(selectedTree.id).records : [];
  drawLeafChart(document.querySelector("#growth-chart"), selectedRecords);
}

function renderStories() {
  const feed = document.querySelector("#story-feed");
  const dashboard = document.querySelector("#dashboard-stories");
  const composer = document.querySelector("#story-composer");
  const composerAvatar = document.querySelector("#story-composer-avatar");
  if (composer) composer.hidden = !session;
  if (composerAvatar) renderStoryAvatar(composerAvatar, profile, profile?.full_name || session?.user?.email || "CW");
  feed.replaceChildren();
  if (dashboard) dashboard.replaceChildren();
  bindStoryFeedInteractions();
  if (!stories.length) {
    feed.append(element("div", "empty-state story-empty-state", "No stories yet. Be the first to share."));
    if (dashboard) dashboard.append(element("div", "empty-state story-empty-state", "No stories yet."));
    return;
  }
  stories.forEach((story) => {
    feed.append(createStoryCard(story));
    if (dashboard && dashboard.children.length < 3) dashboard.append(createStoryCard(story, true));
  });
  requestAnimationFrame(updateStoryReadMoreButtons);
  loadStoryInteractions();
}

function renderStoryAvatar(avatar, person, fallbackName) {
  const picture = projectPhotoUrl("profile-pictures", person?.profile_picture);
  if (picture) {
    const image = document.createElement("img");
    image.src = picture;
    image.alt = "";
    avatar.replaceChildren(image);
  } else {
    avatar.textContent = initials(fallbackName || person?.full_name || "CW");
  }
}

function storyIcon(name) {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  icon.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#i-${name}`);
  icon.append(use);
  return icon;
}

function createStoryMenu(story, title) {
  if (!session || (!isAdmin() && story.profile_id !== session.user.id)) return null;

  const menuWrapper = element("div", "story-card-menu");
  const trigger = element("button", "story-menu-button");
  const menu = element("div", "story-menu-popover");
  const menuId = `story-menu-${story.id}`;
  trigger.type = "button";
  trigger.dataset.storyMenuButton = story.id;
  trigger.setAttribute("aria-label", `More actions for ${title}`);
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", menuId);
  trigger.append(storyIcon("more"));
  menu.id = menuId;
  menu.setAttribute("role", "menu");
  menu.hidden = true;

  const edit = element("button", "story-menu-item", "Edit");
  edit.type = "button";
  edit.dataset.editStory = story.id;
  edit.setAttribute("role", "menuitem");
  const remove = element("button", "story-menu-item story-menu-delete", "Delete");
  remove.type = "button";
  remove.dataset.deleteStory = story.id;
  remove.setAttribute("role", "menuitem");
  menu.append(edit, remove);
  menuWrapper.append(trigger, menu);
  return menuWrapper;
}

function createStoryMedia(story, imageUrl) {
  const title = story.title || "Community story";
  const media = element("div", "story-media");
  const backdrop = document.createElement("img");
  backdrop.className = "story-media-backdrop";
  backdrop.src = imageUrl;
  backdrop.alt = "";
  backdrop.setAttribute("aria-hidden", "true");

  const openButton = element("button", "story-image-open");
  openButton.type = "button";
  openButton.dataset.storyImage = imageUrl;
  openButton.dataset.storyTitle = title;
  openButton.setAttribute("aria-label", `Open photo for ${title}`);
  const photo = document.createElement("img");
  photo.className = "story-photo";
  photo.src = imageUrl;
  photo.alt = `Photo for ${title}`;
  const setPortraitStyle = () => {
    if (photo.naturalHeight > photo.naturalWidth) media.classList.add("story-media-portrait");
  };
  photo.addEventListener("load", setPortraitStyle, { once: true });
  openButton.append(photo);
  media.append(backdrop, openButton);
  if (photo.complete && photo.naturalWidth) setPortraitStyle();
  return media;
}

function createStoryCard(story, compact = false) {
  const title = story.title || "Community story";
  const authorName = story.author?.full_name || "Community member";
  const card = element("article", `panel story-card searchable${compact ? " story-card-compact" : ""}`);
  card.dataset.storyId = story.id;

  const header = element("header", "story-card-header");
  const author = element("div", "story-author");
  const avatar = element("span", "story-avatar");
  avatar.setAttribute("aria-hidden", "true");
  renderStoryAvatar(avatar, story.author, authorName);
  const identity = element("div", "story-author-identity");
  identity.append(element("strong", "", authorName));
  const date = element("time", "story-author-date", formatDate(story.created_at));
  if (story.created_at) date.dateTime = story.created_at;
  identity.append(date);
  author.append(avatar, identity);
  header.append(author);
  if (!compact) {
    const menu = createStoryMenu(story, title);
    if (menu) header.append(menu);
  }
  card.append(header);

  const content = element("div", "story-content");
  content.append(element("h2", "story-title", title));
  const body = element("p", "story-body", story.content || "");
  content.append(body);
  if (!compact) {
    const more = element("button", "story-more-button", "See more");
    more.type = "button";
    more.dataset.storyExpand = "";
    more.setAttribute("aria-expanded", "false");
    more.hidden = true;
    content.append(more);
  }
  card.append(content);

  const imageUrl = projectPhotoUrl("story-images", story.image_url);
  if (imageUrl) card.append(createStoryMedia(story, imageUrl));

  const reactions = element("div", "story-reaction-row");
  reactions.dataset.storyReactionRow = story.id;
  reactions.hidden = true;
  const likes = element("div", "story-like-count");
  likes.append(storyIcon("heart"));
  const likeCount = element("span", "", "0 likes");
  likeCount.id = `like-count-${story.id}`;
  likes.append(likeCount);
  const commentCount = element("button", "story-comment-count", "0 comments");
  commentCount.type = "button";
  commentCount.dataset.storyCommentsToggle = story.id;
  commentCount.setAttribute("aria-expanded", "false");
  commentCount.setAttribute("aria-label", `Show comments for ${title}`);
  reactions.append(likes, commentCount);
  card.append(reactions);

  if (!compact) {
    const actions = element("div", "story-action-bar");
    const like = element("button", "like-button", "Like");
    like.type = "button";
    like.dataset.storyLike = story.id;
    like.setAttribute("aria-pressed", "false");
    like.prepend(storyIcon("heart"));
    const comment = element("button", "comment-button", "Comment");
    comment.type = "button";
    comment.dataset.storyCommentsToggle = story.id;
    comment.setAttribute("aria-expanded", "false");
    comment.setAttribute("aria-label", `Comment on ${title}`);
    comment.prepend(storyIcon("chat"));
    actions.append(like, comment);
    card.append(actions);

    const commentArea = element("section", "comment-area");
    commentArea.dataset.storyCommentArea = story.id;
    commentArea.setAttribute("aria-label", `Comments on ${title}`);
    commentArea.hidden = true;
    const commentList = element("ol", "comment-list");
    commentList.dataset.storyCommentList = story.id;
    const form = element("form", "comment-entry");
    form.dataset.commentStory = story.id;
    const commentAvatar = element("span", "story-avatar story-comment-avatar");
    commentAvatar.setAttribute("aria-hidden", "true");
    renderStoryAvatar(commentAvatar, profile, profile?.full_name || session?.user?.email || "CW");
    const input = element("input");
    input.type = "text";
    input.name = "comment";
    input.maxLength = 500;
    input.required = true;
    input.placeholder = "Write a comment…";
    const send = element("button", "comment-send-button");
    send.type = "submit";
    send.setAttribute("aria-label", "Send comment");
    send.append(storyIcon("send"));
    form.append(commentAvatar, input, send);
    commentArea.append(commentList, form);
    card.append(commentArea);
  }
  return card;
}

function closeStoryMenus(feed, restoreFocus = false) {
  feed.querySelectorAll(".story-menu-popover:not([hidden])").forEach((menu) => {
    menu.hidden = true;
    const trigger = menu.parentElement.querySelector("[data-story-menu-button]");
    trigger?.setAttribute("aria-expanded", "false");
    if (restoreFocus) trigger?.focus();
  });
}

function toggleStoryComments(button) {
  const card = button.closest(".story-card");
  const area = card?.querySelector(".comment-area");
  if (!area) return;
  const opening = button.classList.contains("comment-button") || area.hidden;
  area.hidden = !opening;
  const title = card.querySelector(".story-title")?.textContent || "story";
  card.querySelectorAll("[data-story-comments-toggle]").forEach((toggle) => {
    toggle.setAttribute("aria-expanded", String(opening));
    toggle.setAttribute("aria-label", `${opening ? "Hide" : "Show"} comments for ${title}`);
  });
  if (opening && button.classList.contains("comment-button")) {
    area.querySelector('input[name="comment"]')?.focus();
  }
}

function openStoryLightbox(trigger) {
  const source = trigger.dataset.storyImage;
  if (!source) return;
  const lightbox = element("div", "story-lightbox");
  lightbox.setAttribute("role", "dialog");
  lightbox.setAttribute("aria-modal", "true");
  lightbox.setAttribute("aria-label", `Photo for ${trigger.dataset.storyTitle || "community story"}`);
  const panel = element("div", "story-lightbox-panel");
  const closeButton = element("button", "story-lightbox-close");
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", "Close photo");
  closeButton.append(storyIcon("close"));
  const photo = document.createElement("img");
  photo.src = source;
  photo.alt = `Photo for ${trigger.dataset.storyTitle || "community story"}`;
  panel.append(closeButton, photo);
  lightbox.append(panel);

  const close = () => {
    document.removeEventListener("keydown", onKeydown);
    lightbox.remove();
    if (trigger.isConnected) trigger.focus();
  };
  const onKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      event.preventDefault();
      closeButton.focus();
    }
  };
  closeButton.addEventListener("click", close);
  lightbox.addEventListener("click", (event) => {
    if (event.target === lightbox) close();
  });
  document.addEventListener("keydown", onKeydown);
  document.body.append(lightbox);
  closeButton.focus();
}

function updateStoryReadMoreButtons() {
  const section = document.querySelector("#stories");
  if (!section?.classList.contains("active")) return;
  section.querySelectorAll(".story-card:not(.story-card-compact) .story-body").forEach((body) => {
    const button = body.parentElement.querySelector("[data-story-expand]");
    if (!button) return;
    const expanded = body.classList.contains("story-body-expanded");
    if (expanded) body.classList.remove("story-body-expanded");
    const overflows = body.scrollHeight > body.clientHeight + 1;
    if (expanded && overflows) body.classList.add("story-body-expanded");
    if (expanded && !overflows) {
      button.textContent = "See more";
      button.setAttribute("aria-expanded", "false");
    }
    button.hidden = !overflows;
  });
}

function bindStoryFeedInteractions() {
  const feed = document.querySelector("#story-feed");
  if (feed.dataset.interactionsBound) return;
  feed.dataset.interactionsBound = "true";
  feed.addEventListener("click", (event) => {
    const menuButton = event.target.closest("[data-story-menu-button]");
    if (menuButton) {
      const menu = menuButton.parentElement.querySelector('[role="menu"]');
      const shouldOpen = menu.hidden;
      closeStoryMenus(feed);
      if (shouldOpen) {
        menu.hidden = false;
        menuButton.setAttribute("aria-expanded", "true");
        menu.querySelector('[role="menuitem"]')?.focus();
      }
      return;
    }
    if (event.target.closest("[data-edit-story], [data-delete-story]")) {
      closeStoryMenus(feed);
      return;
    }
    const expandButton = event.target.closest("[data-story-expand]");
    if (expandButton) {
      const body = expandButton.parentElement.querySelector(".story-body");
      const expanded = body.classList.toggle("story-body-expanded");
      expandButton.textContent = expanded ? "See less" : "See more";
      expandButton.setAttribute("aria-expanded", String(expanded));
      return;
    }
    const commentsButton = event.target.closest("[data-story-comments-toggle]");
    if (commentsButton) {
      toggleStoryComments(commentsButton);
    }
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".story-card-menu")) closeStoryMenus(feed);
    const imageButton = event.target.closest("[data-story-image]");
    if (imageButton) openStoryLightbox(imageButton);
  }, true);
  document.addEventListener("keydown", (event) => {
    const menu = feed.querySelector(".story-menu-popover:not([hidden])");
    if (!menu) return;
    const trigger = menu.parentElement.querySelector("[data-story-menu-button]");
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    const activeIndex = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeStoryMenus(feed, true);
    } else if (event.key === "Tab") {
      const leavingMenu = event.shiftKey ? activeIndex === 0 : activeIndex === items.length - 1;
      if (leavingMenu) closeStoryMenus(feed);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const nextIndex = event.key === "Home" ? 0
        : event.key === "End" ? items.length - 1
          : (activeIndex + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      items[nextIndex]?.focus();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      trigger?.focus();
      closeStoryMenus(feed);
    }
  });
  const storiesSection = document.querySelector("#stories");
  const scheduleReadMoreUpdate = () => requestAnimationFrame(updateStoryReadMoreButtons);
  new MutationObserver(scheduleReadMoreUpdate).observe(storiesSection, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("resize", scheduleReadMoreUpdate);
}

async function loadStoryInteractions() {
  if (!stories.length) return;
  const ids = stories.map((story) => story.id);
  const [interactionsResult, commentsResult] = await Promise.all([
    crislynSupabase.from("story_interactions").select("story_id,profile_id").in("story_id", ids),
    crislynSupabase.from("story_comments").select("id,story_id,profile_id,comment,created_at,author:profiles(full_name,profile_picture)").in("story_id", ids).order("created_at", { ascending: true })
  ]);
  if (interactionsResult.error) {
    console.error("Could not load story interactions.", interactionsResult.error);
    return;
  }
  if (commentsResult.error) console.error("Could not load story comments.", commentsResult.error);
  const interactions = interactionsResult.data || [];
  const comments = commentsResult.data || [];
  const profileId = session?.user?.id;
  ids.forEach((id) => {
    const likeCount = interactions.filter((item) => item.story_id === id).length;
    const storyComments = comments.filter((item) => item.story_id === id);
    document.querySelectorAll(".story-card").forEach((card) => {
      if (card.dataset.storyId !== String(id)) return;
      const likeCountNode = card.querySelector(`#like-count-${CSS.escape(id)}`);
      if (likeCountNode) likeCountNode.textContent = `${likeCount} ${likeCount === 1 ? "like" : "likes"}`;
      card.querySelectorAll("[data-story-like]").forEach((button) => {
        const liked = Boolean(profileId && interactions.some((item) => item.story_id === id && item.profile_id === profileId));
        button.classList.toggle("liked", liked);
        button.setAttribute("aria-pressed", String(liked));
      });
      card.querySelectorAll("[data-story-comments-toggle]").forEach((button) => {
        button.textContent = commentsResult.error ? "Comments unavailable" : `${storyComments.length} ${storyComments.length === 1 ? "comment" : "comments"}`;
      });
      const reactionRow = card.querySelector("[data-story-reaction-row]");
      if (reactionRow) reactionRow.hidden = likeCount === 0 && storyComments.length === 0;
      const commentList = card.querySelector(".comment-list");
      if (commentList) {
        commentList.replaceChildren();
        if (commentsResult.error) {
          commentList.append(element("li", "story-comment-error", "Comments could not be loaded."));
        } else {
          storyComments.forEach((comment) => {
            const item = element("li", "story-comment");
            const avatar = element("span", "story-avatar story-comment-avatar");
            avatar.setAttribute("aria-hidden", "true");
            renderStoryAvatar(avatar, comment.author, comment.author?.full_name || "Community member");
            const body = element("div", "story-comment-body");
            const bubble = element("div", "story-comment-bubble");
            bubble.append(
              element("strong", "story-comment-author", comment.author?.full_name || "Community member"),
              element("p", "story-comment-text", comment.comment || "")
            );
            const date = element("time", "story-comment-date", formatDate(comment.created_at));
            if (comment.created_at) date.dateTime = comment.created_at;
            body.append(bubble, date);
            item.append(avatar, body);
            commentList.append(item);
          });
        }
      }
    });
  });
}

const dashboardChartColors = ["#D97757", "#2D8065", "#486A91", "#B58B3B", "#8067A9", "#3A9A9A", "#B85F7D"];

function dashboardSpeciesKey(tree) {
  return String(tree?.common_name || tree?.scientific_name || "").trim();
}

function dashboardContributorName(tree) {
  return tree?.planted_by_profile?.full_name
    || profiles.find((person) => person.id === tree?.planted_by)?.full_name
    || "Contributor not recorded";
}

function dashboardAnalyticsData() {
  const selectedTrees = trees.filter((tree) => {
    const species = dashboardSpeciesKey(tree) || "Species not recorded";
    if (dashboardFilters.species !== "all" && dashboardFilters.species !== species) return false;
    if (dashboardFilters.contributor === "unassigned" && tree.planted_by) return false;
    if (dashboardFilters.contributor !== "all" && dashboardFilters.contributor !== "unassigned" && tree.planted_by !== dashboardFilters.contributor) return false;
    return true;
  });
  const treeIds = new Set(selectedTrees.map((tree) => tree.id));
  const invalidDateRange = Boolean(dashboardFilters.from && dashboardFilters.to && dashboardFilters.from > dashboardFilters.to);
  const selectedMonitoring = monitoring.filter((record) => {
    if (!treeIds.has(record.tree_id) || invalidDateRange) return false;
    if (dashboardFilters.status === "verified" && record.is_estimated) return false;
    if (dashboardFilters.status === "sample" && !record.is_estimated) return false;
    const date = String(record.observation_date || "");
    if (dashboardFilters.from && (!date || date < dashboardFilters.from)) return false;
    if (dashboardFilters.to && (!date || date > dashboardFilters.to)) return false;
    return true;
  });
  return { trees: selectedTrees, monitoring: selectedMonitoring, invalidDateRange };
}

function syncDashboardFilterOptions() {
  const speciesSelect = document.querySelector("#dashboard-filter-species");
  const contributorSelect = document.querySelector("#dashboard-filter-contributor");
  if (!speciesSelect || !contributorSelect) return;
  const species = [...new Set(trees.map((tree) => dashboardSpeciesKey(tree) || "Species not recorded"))].sort((a, b) => a.localeCompare(b));
  const selectedSpecies = dashboardFilters.species;
  speciesSelect.replaceChildren(new Option("All species", "all"));
  species.forEach((name) => speciesSelect.add(new Option(name, name)));
  dashboardFilters.species = selectedSpecies === "all" || species.includes(selectedSpecies) ? selectedSpecies : "all";
  speciesSelect.value = dashboardFilters.species;

  const contributorsById = new Map();
  trees.filter((tree) => tree.planted_by).forEach((tree) => contributorsById.set(tree.planted_by, dashboardContributorName(tree)));
  const hasUnassigned = trees.some((tree) => !tree.planted_by);
  const selectedContributor = dashboardFilters.contributor;
  contributorSelect.replaceChildren(new Option("All contributors", "all"));
  [...contributorsById.entries()].sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, name]) => contributorSelect.add(new Option(name, id)));
  if (hasUnassigned) contributorSelect.add(new Option("Contributor not recorded", "unassigned"));
  dashboardFilters.contributor = selectedContributor === "all"
    || selectedContributor === "unassigned" && hasUnassigned
    || contributorsById.has(selectedContributor)
    ? selectedContributor
    : "all";
  contributorSelect.value = dashboardFilters.contributor;
}

function latestMonitoringRecord(records) {
  return [...records].sort((a, b) => {
    const dateOrder = String(b.observation_date || "").localeCompare(String(a.observation_date || ""));
    return dateOrder || String(b.created_at || "").localeCompare(String(a.created_at || ""));
  })[0] || null;
}

function latestRecordsPerTreeDate(records, hasValue = (record) => record.leaf_count != null && Number.isInteger(Number(record.leaf_count))) {
  const byTreeAndDate = new Map();
  records.forEach((record) => {
    if (!record.observation_date || !hasValue(record)) return;
    const key = `${record.tree_id}|${record.observation_date || ""}`;
    const current = byTreeAndDate.get(key);
    if (!current || String(record.created_at || "") > String(current.created_at || "")) byTreeAndDate.set(key, record);
  });
  return [...byTreeAndDate.values()].sort((a, b) => {
    const dateOrder = String(a.observation_date || "").localeCompare(String(b.observation_date || ""));
    return dateOrder || String(a.tree_id || "").localeCompare(String(b.tree_id || ""));
  });
}

function svgNode(name, attributes = {}, text = "") {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
  if (text) node.textContent = text;
  return node;
}

function createAnalyticsSvg(title, width, height, className = "") {
  const svg = svgNode("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": title,
    focusable: "false",
    class: className
  });
  svg.style.width = `${width}px`;
  svg.style.height = `${height}px`;
  svg.append(svgNode("title", {}, title));
  return svg;
}

function showAnalyticsEmpty(container, message) {
  container.replaceChildren(element("div", "empty-state analytics-empty-state", message));
}

function appendChartLegend(container, items) {
  if (!items.length) return;
  const legend = element("ul", "analytics-chart-legend");
  items.forEach((item) => {
    const entry = element("li");
    const swatch = element("span", "analytics-legend-swatch");
    swatch.style.setProperty("--legend-color", item.color);
    swatch.setAttribute("aria-hidden", "true");
    entry.append(swatch, element("span", "", item.label));
    if (item.value !== undefined) entry.append(element("strong", "", String(item.value)));
    legend.append(entry);
  });
  container.append(legend);
}

function renderGroupedGrowthChart(container, selectedTrees, records) {
  if (dashboardMonitoringDataError || dashboardTreeDataError) {
    showAnalyticsEmpty(container, "Monitoring data could not be loaded. Check the Supabase connection and try again.");
    return;
  }
  const measured = latestRecordsPerTreeDate(records, (record) => record.leaf_count != null && Number.isInteger(Number(record.leaf_count)));
  const dates = [...new Set(measured.map((record) => record.observation_date).filter(Boolean))].sort();
  const measuredTreeIds = new Set(measured.map((record) => record.tree_id));
  const chartTrees = selectedTrees.filter((tree) => measuredTreeIds.has(tree.id));
  if (!dates.length || !chartTrees.length) {
    showAnalyticsEmpty(container, "No leaf-count records match the selected filters.");
    return;
  }
  const width = Math.max(760, dates.length * 88);
  const height = 300;
  const left = 54;
  const right = 18;
  const top = 18;
  const bottom = 54;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const maxValue = Math.max(1, ...measured.map((record) => Number(record.leaf_count)));
  const chartMax = Math.ceil(maxValue / 5) * 5 || 5;
  const svg = createAnalyticsSvg("Line chart comparing recorded tree leaf counts by monitoring date", width, height, "analytics-svg analytics-svg-wide");
  for (let tick = 0; tick <= 4; tick++) {
    const value = chartMax * (1 - tick / 4);
    const y = top + tick * (plotHeight / 4);
    svg.append(svgNode("line", { x1: left, y1: y, x2: width - right, y2: y, class: "analytics-grid-line" }));
    svg.append(svgNode("text", { x: left - 9, y: y + 4, "text-anchor": "end", class: "analytics-axis-label" }, String(Math.round(value))));
  }
  svg.append(svgNode("text", { transform: `translate(14 ${top + plotHeight / 2}) rotate(-90)`, "text-anchor": "middle", class: "analytics-axis-label" }, "Leaves"));
  const recordByTreeDate = new Map(measured.map((record) => [`${record.tree_id}|${record.observation_date}`, record]));
  dates.forEach((date, dateIndex) => {
    const x = dates.length === 1 ? left + plotWidth / 2 : left + dateIndex * plotWidth / (dates.length - 1);
    const tickDate = new Date(`${date}T12:00:00`);
    const label = Number.isNaN(tickDate.getTime()) ? date : new Intl.DateTimeFormat("en", { day: "2-digit", month: "short" }).format(tickDate);
    svg.append(svgNode("text", { x, y: height - 19, "text-anchor": "middle", class: "analytics-axis-label" }, label));
  });
  chartTrees.forEach((tree, treeIndex) => {
    const color = dashboardChartColors[treeIndex % dashboardChartColors.length];
    const points = dates.map((date, index) => {
      const record = recordByTreeDate.get(`${tree.id}|${date}`);
      if (!record) return null;
      const value = Number(record.leaf_count);
      return {
        x: dates.length === 1 ? left + plotWidth / 2 : left + index * plotWidth / (dates.length - 1),
        y: top + plotHeight - value / chartMax * plotHeight,
        record,
        value
      };
    }).filter(Boolean);
    if (!points.length) return;
    svg.append(svgNode("path", {
      d: points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" "),
      fill: "none",
      stroke: color,
      class: "analytics-line"
    }));
    points.forEach((point) => {
      const label = `${tree.tree_number || "Tree"} — ${tree.common_name || "Species not recorded"}: ${point.value} leaves on ${formatDate(point.record.observation_date)}${point.record.is_estimated ? " (simulated sample)" : ""}`;
      const marker = svgNode("circle", {
        cx: point.x,
        cy: point.y,
        r: 4.5,
        fill: color,
        tabindex: "0",
        role: "img",
        "aria-label": label,
        class: "analytics-point"
      });
      marker.append(svgNode("title", {}, label));
      svg.append(marker);
    });
  });
  container.replaceChildren(svg);
  appendChartLegend(container, chartTrees.map((tree, index) => ({
    label: `${tree.tree_number || "Tree"} · ${tree.common_name || "Species not recorded"}`,
    color: dashboardChartColors[index % dashboardChartColors.length]
  })));
}

function renderConditionTrendChart(container, selectedTrees, records) {
  if (dashboardMonitoringDataError || dashboardTreeDataError) {
    showAnalyticsEmpty(container, "Monitoring data could not be loaded. Check the Supabase connection and try again.");
    return;
  }
  const rated = latestRecordsPerTreeDate(records, (record) => conditionScoreByStatus.has(record.overall_condition));
  const dates = [...new Set(rated.map((record) => record.observation_date))].sort();
  const ratedTreeIds = new Set(rated.map((record) => record.tree_id));
  const chartTrees = selectedTrees.filter((tree) => ratedTreeIds.has(tree.id));
  if (!dates.length || !chartTrees.length) {
    showAnalyticsEmpty(container, "No recorded tree-condition ratings match the selected filters.");
    return;
  }
  const recordByTreeDate = new Map(rated.map((record) => [`${record.tree_id}|${record.observation_date}`, record]));
  const width = Math.max(760, dates.length * 88);
  const height = 300;
  const left = 54;
  const right = 20;
  const top = 20;
  const bottom = 54;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const svg = createAnalyticsSvg("Line chart of mapped tree-condition scores by monitoring date", width, height, "analytics-svg analytics-svg-wide");
  for (let tick = 0; tick <= 4; tick++) {
    const value = 100 - tick * 25;
    const y = top + tick * (plotHeight / 4);
    svg.append(svgNode("line", { x1: left, y1: y, x2: width - right, y2: y, class: "analytics-grid-line" }));
    svg.append(svgNode("text", { x: left - 9, y: y + 4, "text-anchor": "end", class: "analytics-axis-label" }, `${value}%`));
  }
  svg.append(svgNode("text", { transform: `translate(14 ${top + plotHeight / 2}) rotate(-90)`, "text-anchor": "middle", class: "analytics-axis-label" }, "Mapped score"));
  dates.forEach((date, index) => {
    const x = dates.length === 1 ? left + plotWidth / 2 : left + index * plotWidth / (dates.length - 1);
    const tickDate = new Date(`${date}T12:00:00`);
    const label = Number.isNaN(tickDate.getTime()) ? date : new Intl.DateTimeFormat("en", { day: "2-digit", month: "short" }).format(tickDate);
    svg.append(svgNode("text", { x, y: height - 19, "text-anchor": "middle", class: "analytics-axis-label" }, label));
  });
  chartTrees.forEach((tree, treeIndex) => {
    const color = dashboardChartColors[treeIndex % dashboardChartColors.length];
    const points = dates.map((date, index) => {
      const record = recordByTreeDate.get(`${tree.id}|${date}`);
      if (!record) return null;
      const value = conditionScoreByStatus.get(record.overall_condition);
      return {
        x: dates.length === 1 ? left + plotWidth / 2 : left + index * plotWidth / (dates.length - 1),
        y: top + plotHeight - value / 100 * plotHeight,
        record,
        value
      };
    }).filter(Boolean);
    if (!points.length) return;
    svg.append(svgNode("path", {
      d: points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" "),
      fill: "none",
      stroke: color,
      class: "analytics-line"
    }));
    points.forEach((point) => {
      const label = `${tree.tree_number || "Tree"} — ${tree.common_name || "Species not recorded"}: ${point.record.overall_condition} condition, mapped to ${point.value}% on ${formatDate(point.record.observation_date)}${point.record.is_estimated ? " (simulated sample)" : ""}`;
      const marker = svgNode("circle", {
        cx: point.x,
        cy: point.y,
        r: 4.5,
        fill: color,
        tabindex: "0",
        role: "img",
        "aria-label": label,
        class: "analytics-point"
      });
      marker.append(svgNode("title", {}, label));
      svg.append(marker);
    });
  });
  container.replaceChildren(svg);
  appendChartLegend(container, chartTrees.map((tree, index) => ({
    label: `${tree.tree_number || "Tree"} · ${tree.common_name || "Species not recorded"}`,
    color: dashboardChartColors[index % dashboardChartColors.length]
  })));
}

function renderWeatherTimelineChart(container, selectedTrees, records) {
  if (dashboardMonitoringDataError || dashboardTreeDataError) {
    showAnalyticsEmpty(container, "Monitoring data could not be loaded. Check the Supabase connection and try again.");
    return;
  }
  const selectedTreeIds = new Set(selectedTrees.map((tree) => tree.id));
  const weatherRecords = records
    .filter((record) => selectedTreeIds.has(record.tree_id) && record.observation_date && record.weather_event && record.weather_event !== "not_recorded")
    .sort((a, b) => String(a.observation_date).localeCompare(String(b.observation_date)) || String(a.created_at || "").localeCompare(String(b.created_at || "")));
  if (!weatherRecords.length) {
    showAnalyticsEmpty(container, "No weather observations are recorded yet. Weather scenarios marked simulated are not historical weather.");
    return;
  }
  const chartTreeIds = new Set(weatherRecords.map((record) => record.tree_id));
  const chartTrees = selectedTrees.filter((tree) => chartTreeIds.has(tree.id));
  const dates = [...new Set(weatherRecords.map((record) => record.observation_date))].sort();
  const width = Math.max(760, dates.length * 100);
  const height = Math.max(190, 84 + chartTrees.length * 58);
  const left = 168;
  const right = 24;
  const top = 28;
  const bottom = 42;
  const plotWidth = width - left - right;
  const svg = createAnalyticsSvg("Weather observations and tree monitoring timeline", width, height, "analytics-svg analytics-svg-wide");
  const weatherRecordSet = new Set(weatherRecords);
  const xForDate = (date) => dates.length === 1
    ? left + plotWidth / 2
    : left + dates.indexOf(date) * plotWidth / (dates.length - 1);
  dates.forEach((date, index) => {
    const x = xForDate(date);
    svg.append(svgNode("line", { x1: x, y1: top, x2: x, y2: height - bottom, class: "analytics-grid-line" }));
    const tickDate = new Date(`${date}T12:00:00`);
    const label = Number.isNaN(tickDate.getTime()) ? date : new Intl.DateTimeFormat("en", { day: "2-digit", month: "short" }).format(tickDate);
    svg.append(svgNode("text", { x, y: height - 16, "text-anchor": "middle", class: "analytics-axis-label" }, label));
  });
  const previousObservationByRecord = new Map();
  chartTrees.forEach((tree) => {
    const observations = records.filter((record) => record.tree_id === tree.id)
      .sort((a, b) => String(a.observation_date || "").localeCompare(String(b.observation_date || "")) || String(a.created_at || "").localeCompare(String(b.created_at || "")));
    let previous = null;
    observations.forEach((record) => {
      if (weatherRecordSet.has(record)) previousObservationByRecord.set(record, previous);
      if (record.leaf_count != null && Number.isInteger(Number(record.leaf_count))) previous = record;
    });
  });
  chartTrees.forEach((tree, treeIndex) => {
    const y = top + 22 + treeIndex * 58;
    svg.append(svgNode("line", { x1: left, y1: y, x2: width - right, y2: y, class: "analytics-grid-line" }));
    svg.append(svgNode("text", { x: left - 12, y: y + 4, "text-anchor": "end", class: "analytics-axis-label" }, `${tree.tree_number || "Tree"} · ${tree.common_name || "Tree"}`));
    const treeEvents = weatherRecords.filter((record) => record.tree_id === tree.id);
    const eventPoints = treeEvents.map((record) => ({ x: xForDate(record.observation_date), y, record }));
    if (eventPoints.length > 1) {
      svg.append(svgNode("path", {
        d: eventPoints.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" "),
        fill: "none",
        stroke: "#AAB4BB",
        "stroke-width": 1.5,
        "stroke-dasharray": "4 5"
      }));
    }
    eventPoints.forEach((point) => {
      const { record } = point;
      const previous = previousObservationByRecord.get(record);
      const previousLeafCount = previous?.leaf_count == null ? null : Number(previous.leaf_count);
      const currentLeafCount = record.leaf_count != null && Number.isInteger(Number(record.leaf_count))
        ? Number(record.leaf_count)
        : null;
      const delta = previousLeafCount == null || currentLeafCount == null ? null : currentLeafCount - previousLeafCount;
      const deltaLabel = delta == null ? "" : ` Since previous displayed check: ${delta > 0 ? "+" : ""}${delta} leaves${previous?.weather_event && previous.weather_event !== "not_recorded" ? `; previous event: ${weatherEventLabel(previous.weather_event)}${previous.weather_is_simulated ? " (simulated)" : ""}` : ""}.`;
      const sampleLabel = record.is_estimated ? " Tree measurement is marked estimated/sample." : "";
      const simulatedLabel = record.weather_is_simulated ? " Weather scenario is simulated, not historical." : "";
      const label = `${tree.tree_number || "Tree"} — ${tree.common_name || "Tree"}, ${formatDate(record.observation_date)}: ${weatherEventLabel(record.weather_event)}.${simulatedLabel}${currentLeafCount == null ? " Leaf count not recorded." : ` ${currentLeafCount} leaves.`}${record.overall_condition ? ` Recorded condition: ${record.overall_condition}.` : ""}${deltaLabel} Changes are shown in sequence; this chart does not claim weather caused them.${sampleLabel}`;
      const marker = svgNode("circle", {
        cx: point.x,
        cy: point.y,
        r: 7,
        fill: weatherEventColors.get(record.weather_event) || "#596779",
        tabindex: "0",
        role: "img",
        "aria-label": label,
        class: "analytics-point weather-timeline-point"
      });
      marker.append(svgNode("title", {}, label));
      svg.append(marker);
      svg.append(svgNode("text", {
        x: point.x,
        y: point.y - 13,
        "text-anchor": "middle",
        class: "analytics-weather-count"
      }, currentLeafCount == null ? "— leaves" : `${currentLeafCount} leaves`));
      if (delta != null) {
        const changeLabel = `${delta > 0 ? "+" : ""}${delta}`;
        const change = svgNode("text", {
          x: point.x,
          y: point.y + 22,
          "text-anchor": "middle",
          class: `analytics-weather-change${delta < 0 ? " is-negative" : delta > 0 ? " is-positive" : ""}`
        }, changeLabel);
        change.append(svgNode("title", {}, `Change since previous displayed check: ${delta > 0 ? "+" : ""}${delta} leaves`));
        svg.append(change);
      }
    });
  });
  container.replaceChildren(svg);
  const eventTypes = [...new Set(weatherRecords.map((record) => record.weather_event))];
  appendChartLegend(container, eventTypes.map((event) => ({
    label: weatherEventLabel(event),
    color: weatherEventColors.get(event) || "#596779"
  })));
  const simulatedCount = weatherRecords.filter((record) => record.weather_is_simulated).length;
  container.append(element("p", "analytics-chart-note", `${simulatedCount} of ${weatherRecords.length} displayed weather ${weatherRecords.length === 1 ? "entry is" : "entries are"} explicitly marked simulated${simulatedCount ? " and do not represent actual historical weather" : ""}. Leaf-count changes since the prior displayed check are included in marker tooltips; sequence does not establish cause.`));
}

function pieSectorPath(cx, cy, radius, startAngle, endAngle) {
  const start = { x: cx + radius * Math.cos(startAngle), y: cy + radius * Math.sin(startAngle) };
  const end = { x: cx + radius * Math.cos(endAngle), y: cy + radius * Math.sin(endAngle) };
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
}

function renderSpeciesPieChart(container, selectedTrees) {
  if (dashboardTreeDataError) {
    showAnalyticsEmpty(container, "Tree records could not be loaded. Check the Supabase connection and try again.");
    return;
  }
  const counts = new Map();
  selectedTrees.forEach((tree) => {
    const name = dashboardSpeciesKey(tree) || "Species not recorded";
    counts.set(name, (counts.get(name) || 0) + 1);
  });
  const data = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const total = data.reduce((sum, item) => sum + item[1], 0);
  if (!total) {
    showAnalyticsEmpty(container, "No tree records match the selected filters.");
    return;
  }
  const width = 250;
  const height = 230;
  const cx = 125;
  const cy = 112;
  const radius = 82;
  const svg = createAnalyticsSvg(`Pie chart showing distribution of ${total} planted trees by species`, width, height, "analytics-svg analytics-svg-pie");
  if (data.length === 1) {
    const [name, count] = data[0];
    const circle = svgNode("circle", { cx, cy, r: radius, fill: dashboardChartColors[0], tabindex: "0", role: "img", "aria-label": `${name}: ${count} trees, 100 percent` });
    circle.append(svgNode("title", {}, `${name}: ${count} ${count === 1 ? "tree" : "trees"} (100%)`));
    svg.append(circle);
  } else {
    let startAngle = -Math.PI / 2;
    data.forEach(([name, count], index) => {
      const endAngle = startAngle + count / total * Math.PI * 2;
      const percentage = count / total * 100;
      const path = svgNode("path", {
        d: pieSectorPath(cx, cy, radius, startAngle, endAngle),
        fill: dashboardChartColors[index % dashboardChartColors.length],
        stroke: "#F7F4ED",
        "stroke-width": 2,
        tabindex: "0",
        role: "img",
        "aria-label": `${name}: ${count} ${count === 1 ? "tree" : "trees"}, ${percentage.toFixed(1)} percent`
      });
      path.append(svgNode("title", {}, `${name}: ${count} ${count === 1 ? "tree" : "trees"} (${percentage.toFixed(1)}%)`));
      svg.append(path);
      startAngle = endAngle;
    });
  }
  container.replaceChildren(svg);
  appendChartLegend(container, data.map(([label, count], index) => ({
    label,
    value: `${count} ${count === 1 ? "tree" : "trees"} · ${(count / total * 100).toFixed(1)}%`,
    color: dashboardChartColors[index % dashboardChartColors.length]
  })));
}

function renderContributorDonutChart(container, selectedTrees) {
  if (dashboardTreeDataError) {
    showAnalyticsEmpty(container, "Tree records could not be loaded. Check the Supabase connection and try again.");
    return;
  }
  const counts = new Map();
  selectedTrees.forEach((tree) => {
    const contributorId = tree.planted_by || "unassigned";
    const name = tree.planted_by ? dashboardContributorName(tree) : "Contributor not recorded";
    const current = counts.get(contributorId) || { name, count: 0 };
    current.count++;
    counts.set(contributorId, current);
  });
  const data = [...counts.entries()].map(([id, item]) => ({ id, ...item }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const total = data.reduce((sum, item) => sum + item.count, 0);
  if (!total) {
    showAnalyticsEmpty(container, "No linked contributor records match the selected filters.");
    return;
  }
  const width = 250;
  const height = 230;
  const cx = 125;
  const cy = 108;
  const radius = 72;
  const circumference = 2 * Math.PI * radius;
  const svg = createAnalyticsSvg(`Donut chart showing ${total} tree contributions by community member`, width, height, "analytics-svg analytics-svg-donut");
  svg.append(svgNode("circle", { cx, cy, r: radius, fill: "none", stroke: "rgba(89,103,121,.15)", "stroke-width": 24 }));
  let offset = 0;
  data.forEach((item, index) => {
    const segment = item.count / total * circumference;
    const circle = svgNode("circle", {
      cx, cy, r: radius, fill: "none",
      stroke: dashboardChartColors[index % dashboardChartColors.length],
      "stroke-width": 24,
      "stroke-dasharray": `${segment} ${circumference - segment}`,
      "stroke-dashoffset": -offset,
      transform: `rotate(-90 ${cx} ${cy})`,
      tabindex: "0",
      role: "img",
      "aria-label": `${item.name}: ${item.count} ${item.count === 1 ? "tree contribution" : "tree contributions"}, ${(item.count / total * 100).toFixed(1)} percent`
    });
    circle.append(svgNode("title", {}, `${item.name}: ${item.count} ${item.count === 1 ? "tree" : "trees"} (${(item.count / total * 100).toFixed(1)}%)`));
    svg.append(circle);
    offset += segment;
  });
  svg.append(svgNode("text", { x: cx, y: cy - 2, "text-anchor": "middle", class: "donut-total" }, String(total)));
  svg.append(svgNode("text", { x: cx, y: cy + 18, "text-anchor": "middle", class: "donut-caption" }, "contributions"));
  container.replaceChildren(svg);
  appendChartLegend(container, data.map((item, index) => ({
    label: item.name,
    value: `${item.count} · ${(item.count / total * 100).toFixed(1)}%`,
    color: dashboardChartColors[index % dashboardChartColors.length]
  })));
}

function latestRecordByTree(records) {
  const byTree = new Map();
  records.forEach((record) => {
    const current = byTree.get(record.tree_id);
    const order = `${record.observation_date || ""}|${record.created_at || ""}`;
    const currentOrder = current ? `${current.observation_date || ""}|${current.created_at || ""}` : "";
    if (!current || order > currentOrder) byTree.set(record.tree_id, record);
  });
  return byTree;
}

function renderTreeHealthChart(container, selectedTrees, records) {
  if (dashboardMonitoringDataError || dashboardTreeDataError) {
    showAnalyticsEmpty(container, "Monitoring data could not be loaded. Check the Supabase connection and try again.");
    return;
  }
  const latest = latestRecordByTree(records);
  const counts = new Map(healthStatuses.concat("Unknown").map((status) => [status, 0]));
  selectedTrees.forEach((tree) => {
    const status = latest.get(tree.id)?.overall_condition;
    const category = healthStatuses.includes(status) ? status : "Unknown";
    counts.set(category, counts.get(category) + 1);
  });
  const total = selectedTrees.length;
  if (!total) {
    showAnalyticsEmpty(container, "No tree records match the selected filters.");
    return;
  }
  const estimatedLatestCount = [...latest.values()].filter((record) => record.is_estimated).length;
  const chart = element("div", "health-distribution");
  chart.setAttribute("role", "list");
  healthStatuses.concat("Unknown").forEach((status, index) => {
    const count = counts.get(status) || 0;
    const row = element("div", "health-distribution-row");
    row.setAttribute("role", "listitem");
    const header = element("div", "health-distribution-heading");
    header.append(element("span", "", status), element("strong", "", `${count} · ${(count / total * 100).toFixed(1)}%`));
    const track = element("div", "health-distribution-track");
    const bar = element("span", `health-distribution-bar ${status === "Unknown" ? "is-unknown" : ""}`);
    bar.style.width = `${count / total * 100}%`;
    bar.style.setProperty("--health-color", dashboardChartColors[index % dashboardChartColors.length]);
    track.append(bar);
    row.append(header, track);
    chart.append(row);
  });
  const note = `${latest.size} of ${total} trees have a monitoring record in the selected observation range. Trees without a recorded status are Unknown.${estimatedLatestCount ? ` ${estimatedLatestCount} latest status ${estimatedLatestCount === 1 ? "record is" : "records are"} estimated/sample and should be field-verified.` : ""}`;
  container.replaceChildren(chart, element("p", "analytics-chart-note", note));
}

function renderTreeGrowthSummary(container, selectedTrees, records) {
  if (dashboardTreeDataError || dashboardMonitoringDataError) {
    showAnalyticsEmpty(container, "Tree growth data could not be loaded. Check the Supabase connection and try again.");
    return;
  }
  if (!selectedTrees.length) {
    showAnalyticsEmpty(container, "No tree records match the selected filters.");
    return;
  }
  const summary = element("div", "tree-growth-summary-list");
  selectedTrees.forEach((tree) => {
    const treeRecords = records.filter((record) => record.tree_id === tree.id)
      .filter((record) => record.leaf_count != null && Number.isInteger(Number(record.leaf_count)))
      .sort((a, b) => String(a.observation_date || "").localeCompare(String(b.observation_date || "")));
    const initial = treeRecords.length ? Number(treeRecords[0].leaf_count) : null;
    const latest = treeRecords.length ? Number(treeRecords[treeRecords.length - 1].leaf_count) : null;
    const change = initial == null || latest == null ? "Not recorded" : `${latest > initial ? "+" : ""}${latest - initial} leaves`;
    const row = element("article", "tree-growth-summary-item");
    const copy = element("div", "tree-growth-summary-copy");
    copy.append(element("strong", "", `${tree.tree_number || "Tree"} · ${tree.common_name || "Species not recorded"}`));
    copy.append(element("small", "", `Initial ${initial ?? "—"} → latest ${latest ?? "—"} · ${change}`));
    const latestRecord = treeRecords[treeRecords.length - 1];
    const dateAndQuality = element("div", "tree-growth-summary-date");
    dateAndQuality.append(element("span", "", latestRecord ? formatDate(latestRecord.observation_date) : "No counts"));
    if (latestRecord?.is_estimated) dateAndQuality.append(element("span", "estimated-badge", "Estimated"));
    row.append(copy, dateAndQuality);
    summary.append(row);
  });
  container.replaceChildren(summary);
}

function renderRecentDashboardTrees(container, selectedTrees) {
  container.replaceChildren();
  if (dashboardTreeDataError) {
    container.append(element("div", "empty-state", "Tree contributions could not be loaded."));
    return;
  }
  const recent = [...selectedTrees].sort((a, b) => String(b.created_at || b.date_planted || "").localeCompare(String(a.created_at || a.date_planted || ""))).slice(0, 5);
  if (!recent.length) {
    container.append(element("div", "empty-state", "No tree contributions match the selected filters."));
    return;
  }
  recent.forEach((tree) => {
    const item = element("article", "analytics-activity-item");
    const imageUrl = treePhotoUrl(tree);
    if (imageUrl) {
      const image = document.createElement("img");
      image.src = imageUrl;
      image.alt = `Photograph of ${tree.common_name || "planted tree"}`;
      image.loading = "lazy";
      item.append(image);
    } else {
      item.append(element("span", "analytics-activity-placeholder", initials(tree.common_name || tree.tree_number)));
    }
    const copy = element("div", "analytics-activity-copy");
    copy.append(element("strong", "", `${tree.tree_number || "Tree"} · ${tree.common_name || "Species not recorded"}`));
    copy.append(element("small", "", `Contributor: ${dashboardContributorName(tree)}`));
    copy.append(element("small", "", tree.date_planted ? `Planted ${formatDate(tree.date_planted)}` : "Planting date not recorded"));
    copy.append(element("span", "contribution-recorded-badge", "Contribution recorded"));
    const view = element("button", "analytics-inline-link", "View tree");
    view.type = "button";
    view.dataset.openTree = tree.id;
    copy.append(view);
    item.append(copy);
    container.append(item);
  });
}

function renderRecentMonitoring(container, records) {
  container.replaceChildren();
  if (dashboardMonitoringDataError || dashboardTreeDataError) {
    container.append(element("div", "empty-state", "Monitoring activity could not be loaded."));
    return;
  }
  const recent = [...records].sort((a, b) => {
    const dateOrder = String(b.observation_date || "").localeCompare(String(a.observation_date || ""));
    return dateOrder || String(b.created_at || "").localeCompare(String(a.created_at || ""));
  }).slice(0, 6);
  if (!recent.length) {
    container.append(element("div", "empty-state", "No monitoring activity matches the selected filters."));
    return;
  }
  recent.forEach((record) => {
    const tree = trees.find((item) => item.id === record.tree_id);
    const item = element("article", "analytics-activity-item monitoring-activity-item");
    const copy = element("div", "analytics-activity-copy");
    copy.append(element("strong", "", `${tree?.tree_number || "Tree"} · ${tree?.common_name || "Tree name not recorded"}`));
    copy.append(element("small", "", `${formatDate(record.observation_date)} · ${record.leaf_count == null ? "Leaf count not recorded" : `${record.leaf_count} leaves`}`));
    copy.append(element("span", `health-badge ${healthStatusClass(record.overall_condition)}`, record.overall_condition || "Unknown"));
    if (record.weather_event && record.weather_event !== "not_recorded") {
      copy.append(element("small", "", `${weatherEventLabel(record.weather_event)}${record.weather_is_simulated ? " · simulated, not historical" : ""}`));
    }
    copy.append(element("small", "", record.observations || "No observation summary recorded."));
    if (record.is_estimated) copy.append(element("span", "estimated-badge", "Estimated sample — verify in field"));
    item.append(copy);
    container.append(item);
  });
}

function renderContributorLeaderboard(container, selectedTrees) {
  container.replaceChildren();
  if (dashboardTreeDataError) {
    container.append(element("div", "empty-state", "Contributor records could not be loaded."));
    return;
  }
  const totals = new Map();
  selectedTrees.forEach((tree) => {
    if (!tree.planted_by) return;
    const current = totals.get(tree.planted_by) || { name: dashboardContributorName(tree), count: 0 };
    current.count++;
    totals.set(tree.planted_by, current);
  });
  const leaders = [...totals.entries()].map(([id, value]) => ({ id, ...value }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  if (!leaders.length) {
    container.append(element("div", "empty-state", "No linked contributor records match the selected filters."));
    return;
  }
  leaders.slice(0, 6).forEach((leader, index) => {
    const row = element("article", "leaderboard-row");
    row.append(element("span", "leaderboard-rank", String(index + 1).padStart(2, "0")));
    const profilePicture = profiles.find((person) => person.id === leader.id)?.profile_picture;
    const pictureUrl = projectPhotoUrl("profile-pictures", profilePicture);
    if (pictureUrl) {
      const image = document.createElement("img");
      image.src = pictureUrl;
      image.alt = "";
      image.loading = "lazy";
      row.append(image);
    } else {
      row.append(element("span", "leaderboard-avatar", initials(leader.name)));
    }
    row.append(element("strong", "", leader.name), element("span", "leaderboard-count", `${leader.count} ${leader.count === 1 ? "tree" : "trees"}`));
    container.append(row);
  });
}

function renderDashboardAnalytics() {
  const data = dashboardAnalyticsData();
  const status = document.querySelector("#dashboard-filter-status-message");
  if (status) {
    if (data.invalidDateRange) status.textContent = "The start date must be on or before the end date.";
    else if (dashboardTreeDataError || dashboardMonitoringDataError) status.textContent = "Some analytics data is unavailable. See the page connection status and browser console for details.";
    else status.textContent = `${data.trees.length} trees and ${data.monitoring.length} monitoring records match the current filters.`;
  }
  renderGroupedGrowthChart(document.querySelector("#dashboard-leaf-count-chart"), data.trees, data.monitoring);
  renderSpeciesPieChart(document.querySelector("#dashboard-species-chart"), data.trees);
  renderConditionTrendChart(document.querySelector("#dashboard-condition-chart"), data.trees, data.monitoring);
  renderWeatherTimelineChart(document.querySelector("#dashboard-weather-timeline"), data.trees, data.monitoring);
  renderContributorDonutChart(document.querySelector("#dashboard-contributor-donut"), data.trees);
  renderTreeHealthChart(document.querySelector("#dashboard-health-chart"), data.trees, data.monitoring);
  renderTreeGrowthSummary(document.querySelector("#dashboard-tree-summary"), data.trees, data.monitoring);
  renderRecentDashboardTrees(document.querySelector("#dashboard-trees"), data.trees);
  renderRecentMonitoring(document.querySelector("#dashboard-recent-monitoring"), data.monitoring);
  renderContributorLeaderboard(document.querySelector("#dashboard-leaderboard"), data.trees);
  const quality = document.querySelector("#dashboard-monitoring-analytics");
  if (quality) {
    const estimated = data.monitoring.filter((record) => record.is_estimated).length;
    const monitored = new Set(data.monitoring.map((record) => record.tree_id)).size;
    quality.innerHTML = `<article class="monitoring-metric"><span>Records in range</span><strong>${dashboardMonitoringDataError ? "—" : data.monitoring.length}</strong></article><article class="monitoring-metric"><span>Trees monitored</span><strong>${dashboardMonitoringDataError ? "—" : monitored}</strong></article><article class="monitoring-metric"><span>Estimated sample records</span><strong>${dashboardMonitoringDataError ? "—" : estimated}</strong></article>`;
  }
  const growthNote = document.querySelector("#dashboard-growth-note");
  if (growthNote) {
    const estimatedCount = data.monitoring.filter((record) => record.is_estimated).length;
    growthNote.textContent = estimatedCount
      ? `${estimatedCount} estimated/sample ${estimatedCount === 1 ? "record is" : "records are"} included and marked in tooltips. Verify these observations against field records.`
      : "Only records marked as verified are included. Leaf counts describe observations and do not alone determine tree health.";
  }
}

function renderDashboard() {
  const featured = document.querySelector("#featured-tree");
  const title = document.querySelector("#featured-tree-title");
  if (!selectedTree) {
    featured.classList.remove("empty-state");
    title.textContent = "No registered tree";
    featured.innerHTML = '<div class="empty-state">No tree records available.</div>';
  } else {
    featured.classList.remove("empty-state");
    title.textContent = selectedTree.common_name || selectedTree.tree_number;
    const image = treePhotoUrl(selectedTree);
    featured.innerHTML = `${image ? `<div class="tree-photo"><img src="${escapeText(image)}" alt="${escapeText(selectedTree.common_name || "Tree")}"></div>` : ""}<p><em>${escapeText(selectedTree.scientific_name || "Scientific name not recorded")}</em></p><p>${escapeText(selectedTree.description || "No description has been added.")}</p><p class="tree-feature-contributor">Planted by ${escapeText(selectedTree.planted_by_profile?.full_name || "Community contributor")}</p>`;
  }
  document.querySelector("#dashboard-date").textContent = new Intl.DateTimeFormat("en", {
    weekday: "long", day: "numeric", month: "long", year: "numeric"
  }).format(new Date());
  syncDashboardFilterOptions();
  renderStats();
  renderDashboardAnalytics();
}

function renderWhyStories() {
  const container = document.querySelector("#why-content");
  container.replaceChildren();
  if (!treeStories.length) {
    container.append(element("div", "empty-state", "Community reflections will appear here when members publish stories or profile information."));
    return;
  }
  treeStories.forEach((story) => {
    const card = element("article", "panel reflection-card searchable");
    card.innerHTML = `<p class="eyebrow">${escapeText(story.tree?.tree_number || "Tree contribution")} <span>${escapeText(story.tree?.common_name || "Tree")}</span></p><blockquote>${escapeText(story.content)}</blockquote><p class="reflection-author">${escapeText(story.author?.full_name || "Student contributor")}</p>`;
    container.append(card);
  });
}

function renderLocation() {
  const container = document.querySelector("#location-content");
  const generation = ++locationMapGeneration;
  locationMapController?.destroy?.();
  locationMapController = null;
  locationMapPendingTreeId = "";
  container.replaceChildren();
  const coordinates = trees.map((tree) => ({ tree, position: treeCoordinates(tree) })).filter((item) => item.position);
  const mapPanel = element("section", "panel location-map-panel");
  mapPanel.setAttribute("aria-label", "Community tree planting map");
  const mapHeading = element("div", "location-map-heading");
  const headingCopy = element("div", "location-map-heading-copy");
  headingCopy.append(element("p", "eyebrow", "Community tree record"), element("h2", "", "Tree planting map"), element("p", "location-map-attribution-note", "Street map © OpenStreetMap contributors. Satellite and terrain views open in Google Maps."));
  const controls = element("div", "location-map-controls");
  const resetButton = element("button", "button button-outline location-map-control", "Reset view");
  resetButton.type = "button";
  resetButton.dataset.locationReset = "";
  const fullscreenButton = element("button", "button button-outline location-map-control", "Full screen");
  fullscreenButton.type = "button";
  fullscreenButton.dataset.locationFullscreen = "";
  const focusPosition = coordinates[0]?.position || null;
  const satelliteLink = element("a", "button button-outline location-map-control", "Satellite");
  satelliteLink.target = "_blank";
  satelliteLink.rel = "noopener noreferrer";
  satelliteLink.setAttribute("aria-label", "Open satellite view in Google Maps");
  const terrainLink = element("a", "button button-outline location-map-control", "Terrain");
  terrainLink.target = "_blank";
  terrainLink.rel = "noopener noreferrer";
  terrainLink.setAttribute("aria-label", "Open terrain view in Google Maps");
  [satelliteLink, terrainLink].forEach((link) => {
    const basemap = link === satelliteLink ? "satellite" : "terrain";
    const viewUrl = googleMapsBasemapUrl(focusPosition, basemap);
    if (viewUrl) link.href = viewUrl;
    else {
      link.removeAttribute("href");
      link.setAttribute("aria-disabled", "true");
      link.tabIndex = -1;
    }
  });
  controls.append(resetButton, fullscreenButton, satelliteLink, terrainLink);
  mapHeading.append(headingCopy, controls);
  const mapHost = element("div", "location-map-viewport");
  mapHost.id = "location-map-viewport";
  mapHost.setAttribute("role", "region");
  mapHost.setAttribute("aria-label", "Interactive OpenStreetMap showing trees with recorded coordinates");
  resetButton.addEventListener("click", () => locationMapController?.reset());
  fullscreenButton.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement === mapHost) await document.exitFullscreen();
      else await mapHost.requestFullscreen();
    } catch (error) {
      showToast("Full-screen map view is not available in this browser.");
    }
  });
  mapHost.addEventListener("fullscreenchange", () => locationMapController?.invalidateSize?.());
  mapPanel.append(mapHeading, mapHost);

  const treeList = element("section", "location-tree-list");
  treeList.setAttribute("aria-label", "All planted trees");
  const treeListHeading = element("div", "location-tree-list-heading");
  treeListHeading.append(element("h2", "", "Planted trees"), element("p", "", `${trees.length} ${trees.length === 1 ? "tree" : "trees"} in the community record`));
  const treeGrid = element("div", "location-tree-grid");
  if (!trees.length) {
    treeGrid.append(element("div", "empty-state location-list-empty", "No tree records are available yet."));
  } else {
    trees.forEach((tree) => {
      const position = treeCoordinates(tree);
      const contributor = tree.planted_by_profile?.full_name || profiles.find((person) => person.id === tree.planted_by)?.full_name || "Contributor not recorded";
      const location = treeLocationSummary(tree) || "Planting location not recorded";
      const date = tree.date_planted ? formatDate(tree.date_planted) : "Date planted not recorded";
      const card = element("article", "panel location-tree-card");
      const photoUrl = treePhotoUrl(tree);
      if (photoUrl) {
        const photo = document.createElement("img");
        photo.className = "location-tree-photo";
        photo.src = photoUrl;
        photo.alt = `Photograph of ${tree.common_name || "planted tree"}`;
        photo.loading = "lazy";
        card.append(photo);
      }
      const trigger = element("button", "location-tree-card-main");
      trigger.type = "button";
      trigger.dataset.locationFlyTo = tree.id;
      trigger.setAttribute("aria-label", `${tree.tree_number || "Tree"}: ${tree.common_name || "Tree name not recorded"}. Select to show this tree on the map.`);
      trigger.append(
        element("span", "location-tree-number", tree.tree_number || "Registered tree"),
        element("span", "location-tree-name", tree.common_name || "Tree name not recorded"),
        element("span", "location-tree-contributor", `Contributor: ${contributor}`),
        element("span", "location-tree-detail", location),
        element("span", "location-tree-detail", date),
        element("span", "location-tree-coordinates", position ? formatTreeCoordinates(position) : "Coordinates not recorded")
      );
      card.append(trigger);
      const mapLink = position ? googleMapsSearchUrl(position) : normalizeGoogleMapsUrl(tree.google_maps_url);
      if (mapLink) {
        const openMap = element("a", "button button-outline location-open-google", "View in Google Maps");
        openMap.href = mapLink;
        openMap.target = "_blank";
        openMap.rel = "noopener noreferrer";
        openMap.setAttribute("aria-label", `View ${tree.common_name || "tree"} in Google Maps`);
        card.append(openMap);
      }
      if (position) {
        const basemapLinks = element("div", "location-tree-map-types");
        [["Satellite", "satellite"], ["Terrain", "terrain"]].forEach(([label, basemap]) => {
          const link = element("a", "location-tree-map-type", `${label} view`);
          link.href = googleMapsBasemapUrl(position, basemap);
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          basemapLinks.append(link);
        });
        card.append(basemapLinks);
      }
      if (isAdmin()) {
        const editLocationButton = element("button", "button button-outline location-add-coordinates", position ? "Edit location" : "Add location");
        editLocationButton.type = "button";
        editLocationButton.dataset.treeEdit = tree.id;
        card.append(editLocationButton);
      }
      treeGrid.append(card);
    });
  }
  treeList.append(treeListHeading, treeGrid);
  container.append(mapPanel, treeList);
  if (!coordinates.length) {
    setLocationMapStatus(mapHost, "No planting coordinates have been added yet.", true);
  } else if (!window.L) {
    setLocationMapStatus(mapHost, "The interactive map library did not load. The tree list and Google Maps links remain available below.", true);
  } else if (!locationMapActivated || !document.querySelector("#location")?.classList.contains("active")) {
    setLocationMapStatus(mapHost, "The interactive map will load when this section is opened.", true);
  } else {
    setLocationMapStatus(mapHost, "Loading the community map…");
    initializeLeafletLocationMap(mapHost, coordinates, generation);
  }
}

function treeCoordinates(tree) {
  if (tree?.latitude == null || tree?.longitude == null) return null;
  if (!String(tree.latitude).trim() || !String(tree.longitude).trim()) return null;
  const latitude = Number(tree.latitude);
  const longitude = Number(tree.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { lat: latitude, lng: longitude };
}

function treeLocationSummary(tree) {
  return [tree?.planting_location, tree?.planting_address, tree?.location_description]
    .map((value) => String(value || "").trim())
    .filter((value, index, values) => value && values.indexOf(value) === index)
    .join(" · ");
}

function formatTreeCoordinates(position) {
  return `${position.lat.toFixed(6)}, ${position.lng.toFixed(6)}`;
}

function setLocationMapStatus(host, message, empty = false) {
  const status = element("div", empty ? "empty-state location-map-empty-state" : "location-map-status", message);
  status.dataset.locationMapStatus = "";
  status.setAttribute("role", "status");
  host.replaceChildren(status);
  return status;
}

function createTreeMapPopup(tree, position) {
  const content = element("div", "location-popover-content");
  const imageUrl = treePhotoUrl(tree);
  if (imageUrl) {
    const image = document.createElement("img");
    image.className = "location-popover-image";
    image.src = imageUrl;
    image.alt = `Photograph of ${tree.common_name || "planted tree"}`;
    image.loading = "lazy";
    content.append(image);
  }
  const contributor = tree.planted_by_profile?.full_name
    || profiles.find((person) => person.id === tree.planted_by)?.full_name
    || "Contributor not recorded";
  content.append(
    element("p", "location-popover-number", tree.tree_number || "Registered tree"),
    element("h3", "", tree.common_name || "Tree name not recorded"),
    element("p", "location-popover-contributor", `Contributor: ${contributor}`),
    element("p", "", `Planting location: ${treeLocationSummary(tree) || "Not recorded"}`),
    element("p", "", `Coordinates: ${formatTreeCoordinates(position)}`)
  );
  const googleMapsLink = document.createElement("a");
  googleMapsLink.href = googleMapsSearchUrl(position);
  googleMapsLink.target = "_blank";
  googleMapsLink.rel = "noopener noreferrer";
  googleMapsLink.textContent = "View in Google Maps";
  content.append(googleMapsLink);
  return content;
}

function initializeLeafletLocationMap(host, records, generation) {
  const isCurrent = () => generation === locationMapGeneration
    && host.isConnected
    && document.querySelector("#location")?.classList.contains("active");
  if (!window.L) {
    setLocationMapStatus(host, "The interactive map library did not load. The tree list and Google Maps links remain available below.", true);
    return;
  }
  try {
    const mapCanvas = element("div", "location-map-canvas");
    const status = element("div", "location-map-status", "Loading OpenStreetMap tiles…");
    status.dataset.locationMapStatus = "";
    status.setAttribute("role", "status");
    host.replaceChildren(mapCanvas, status);
    const map = window.L.map(mapCanvas, {
      scrollWheelZoom: false,
      zoomControl: true,
      attributionControl: true
    });
    const positions = records.map((record) => [record.position.lat, record.position.lng]);
    const bounds = window.L.latLngBounds(positions);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (positions.length === 1) map.setView(positions[0], 17);
    else map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16, animate: !reducedMotion });

    const tileLayer = window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
    });
    let tilesLoaded = false;
    let tilesFailed = false;
    tileLayer.on("load", () => {
      if (!isCurrent()) return;
      tilesLoaded = true;
      if (!tilesFailed) status.remove();
    });
    tileLayer.on("tileerror", () => {
      if (!isCurrent()) return;
      tilesFailed = true;
      status.textContent = "Map tiles are temporarily unavailable. Tree details and Google Maps links remain available below.";
      status.classList.add("location-map-status-note");
    });
    tileLayer.addTo(map);

    records.forEach(({ tree, position }) => {
      const marker = window.L.marker([position.lat, position.lng], {
        title: `${tree.tree_number || "Tree"} — ${tree.common_name || "Tree name not recorded"}`
      }).addTo(map);
      marker.bindPopup(createTreeMapPopup(tree, position), { maxWidth: 300 });
    });

    const controller = {
      reset() {
        if (positions.length === 1) map.setView(positions[0], 17, { animate: !reducedMotion });
        else map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16, animate: !reducedMotion });
      },
      flyTo(position) {
        map.setView([position.lat, position.lng], 17, { animate: !reducedMotion });
      },
      invalidateSize() {
        map.invalidateSize();
      },
      destroy() {
        map.remove();
      }
    };
    locationMapController = controller;
    if (locationMapPendingTreeId) {
      const pendingTree = trees.find((tree) => tree.id === locationMapPendingTreeId);
      const pendingPosition = treeCoordinates(pendingTree);
      locationMapPendingTreeId = "";
      if (pendingPosition) controller.flyTo(pendingPosition);
    }
    window.setTimeout(() => {
      if (!isCurrent() || !status.isConnected || tilesLoaded) return;
      status.textContent = "Map tiles could not be reached. Use the tree cards below or open a location in Google Maps.";
      status.classList.add("location-map-status-note");
    }, 12000);
    window.requestAnimationFrame(() => {
      if (isCurrent()) map.invalidateSize();
    });
  } catch (error) {
    console.error("Could not initialize the OpenStreetMap planting map.", error);
    if (isCurrent()) setLocationMapStatus(host, "The interactive map could not be displayed. Tree details and Google Maps links remain available below.", true);
  }
}

function flyToLocationTree(treeId) {
  const tree = trees.find((item) => item.id === treeId);
  const position = treeCoordinates(tree);
  if (!position) {
    showToast("Coordinates have not been recorded for this tree.");
    return;
  }
  if (locationMapController) {
    locationMapController.flyTo(position);
    return;
  }
  const mapStatus = document.querySelector("[data-location-map-status]");
  if (!mapStatus || /could not|unavailable/i.test(mapStatus.textContent)) {
    showToast("The map is not available right now; the tree information is still listed below.");
    return;
  }
  locationMapPendingTreeId = treeId;
}

function renderScience() {
  const content = document.querySelector("#science-content");
  if (!selectedTree) {
    content.innerHTML = '<div class="empty-state">No selected tree science information is available.</div>';
    return;
  }
  const scienceTopics = [
    ["Botanical characteristics", selectedTree.botanical_characteristics],
    ["Tree classification", selectedTree.tree_classification],
    ["Family", selectedTree.family],
    ["Leaf characteristics", selectedTree.leaf_characteristics],
    ["Growth requirements", selectedTree.growth_requirements],
    ["Native or introduced status", selectedTree.origin_status],
    ["Environmental benefits", selectedTree.environmental_benefits],
    ["Ecological importance", selectedTree.ecological_importance],
    ["Community benefits", selectedTree.community_benefits],
    ["Biodiversity", selectedTree.biodiversity],
    ["Sustainability", selectedTree.sustainability],
    ["Sustainable Development Goals", selectedTree.sdg_alignment]
  ];
  content.innerHTML = `<span class="science-tag"><em>${escapeText(selectedTree.scientific_name || "Scientific name not recorded")}</em></span><h2>${escapeText(selectedTree.common_name || "Registered tree")}</h2><p class="lead-copy">${escapeText(selectedTree.description || "Scientific notes have not been added for this tree.")}</p>${scienceTopics.map(([title, detail]) => `<div class="science-topic"><div><h3>${escapeText(title)}</h3><p>${escapeText(detail || "Not recorded")}</p></div></div>`).join("")}<div class="science-topic"><div><h3>Scientific references</h3><p>${selectedTree.science_references ? formatReferences(selectedTree.science_references) : "No sources have been added yet."}</p></div></div>`;
}

function activateSection(id, options = {}) {
  const section = document.getElementById(id) || document.querySelector("#dashboard");
  document.querySelectorAll(".page-section").forEach((item) => item.classList.toggle("active", item === section));
  if (section.id === "location") {
    locationMapActivated = true;
    renderLocation();
  }
  const activeNavSection = section.id === "profile-detail" ? "profiles" : section.id;
  document.querySelectorAll(".nav-link[data-section]").forEach((link) => link.classList.toggle("active", link.dataset.section === activeNavSection));
  document.querySelector("#current-page").textContent = section.dataset.title || "Crislyn World";
  document.body.classList.remove("sidebar-open");
  const hash = options.hash || `#${section.id}`;
  if (options.replace) history.replaceState(null, "", hash);
  else history.pushState(null, "", hash);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showCurrentRoute(replace = true) {
  const route = location.hash.slice(1);
  const profileRoute = route.match(/^profile\/(.+)$/);
  if (profileRoute) {
    let profileId;
    try {
      profileId = decodeURIComponent(profileRoute[1]);
    } catch (error) {
      console.error("Could not read the community profile route.", error);
    }
    const item = profiles.find((candidate) => candidate.id === profileId);
    if (item && (!item.is_archived || isAdmin())) {
      showProfile(item, { replace });
      return;
    }
    selectedProfileId = null;
    activateSection("profiles", { replace });
    return;
  }
  selectedProfileId = null;
  activateSection(route || "dashboard", { replace });
}

function requireAuth() {
  if (session) return true;
  showToast("Sign in to contribute to Crislyn World.");
  setTimeout(() => { window.location.href = "login.html"; }, 500);
  return false;
}

function requireAdmin() {
  if (requireAuth() && isAdmin()) return true;
  if (session) showToast("Only an administrator can manage monitoring records.");
  return false;
}

function profileWriteErrorMessage(error) {
  if (error?.code === "42501" || /row-level security/i.test(error?.message || "")) {
    return "Supabase blocked this change. Run supabase-community-profiles.sql in the Supabase SQL Editor, confirm your account permissions, then sign out and back in.";
  }
  if (/cover_photo|community_role|participation_reason|cover_position|profile_picture_position/i.test(error?.message || "")) {
    return "Profile customization setup is missing. Run supabase-community-profiles.sql in the Supabase SQL Editor.";
  }
  return error?.message || "Could not save this profile change.";
}

function validateUploadFile(bucket, file) {
  const validTypes = bucket === "profile-pictures" || bucket === "profile-covers" || bucket === "tree-images" || bucket === "monitoring-photos" || bucket === "story-images"
    ? ["image/jpeg", "image/png", "image/webp"]
    : [];
  if (!validTypes.includes(file.type)) throw new Error("Only JPG, PNG, and WebP images are allowed.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Image size must be 5 MB or less.");
}

function uploadFile(bucket, file, folder) {
  validateUploadFile(bucket, file);
  const extension = file.name.split(".").pop().toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${folder}/${crypto.randomUUID()}.${extension}`;
  return crislynSupabase.storage.from(bucket).upload(path, file, { cacheControl: "3600", upsert: false }).then(({ data, error }) => {
    if (error) {
      console.error(`Could not upload a file to ${bucket}.`, error);
      if (error.code === "42501" || /row-level security/i.test(error.message || "")) {
        const policyScript = bucket === "profile-pictures" || bucket === "profile-covers"
          ? "supabase-community-profiles.sql"
          : bucket === "monitoring-photos" ? "supabase-monitoring-history.sql" : "supabase-admin-policies.sql";
        const code = error.code || "RLS";
        const message = error.message || "Row-level security denied the upload.";
        if (isAdmin() && (bucket === "profile-pictures" || bucket === "profile-covers")) {
          return (async () => {
            let adminCheck;
            try {
              adminCheck = await crislynSupabase.rpc("is_admin");
            } catch (checkError) {
              console.error("Could not verify the administrator role with Supabase.", checkError);
              throw new Error(`Supabase denied the ${bucket} upload (${code}: ${message}). The admin-role check failed. Confirm ${policyScript} ran in this project's database.`);
            }
            if (adminCheck.error) {
              console.error("Could not verify the administrator role with Supabase.", adminCheck.error);
              throw new Error(`Supabase denied the ${bucket} upload (${code}: ${message}). The admin-role check failed (${adminCheck.error.message}). Confirm ${policyScript} ran in this project's database.`);
            }
            if (adminCheck.data !== true) {
              throw new Error(`This page shows you as an administrator, but Supabase's server-side admin check returned false. Verify that this signed-in user's public.profiles role is admin in the same project. Upload to ${bucket} was denied (${code}: ${message}).`);
            }
            throw new Error(`Supabase recognizes this account as an administrator, but still denied the ${bucket} upload (${code}: ${message}). Verify the storage bucket and “Admins manage community profile images” policy in the same project; migration: ${policyScript}.`);
          })();
        }
        throw new Error(`Supabase denied the ${bucket} upload (${code}: ${message}). Confirm ${policyScript} ran in this project's database and sign in with an account allowed to upload.`);
      }
      throw error;
    }
    return data.path;
  });
}

function validateBackgroundFile(file) {
  const imageTypes = ["image/jpeg", "image/png", "image/webp"];
  const videoTypes = ["video/mp4", "video/webm"];
  if (!imageTypes.includes(file.type) && !videoTypes.includes(file.type)) {
    throw new Error("Choose a JPG, PNG, WebP, MP4, or WebM file.");
  }
  const maxBytes = videoTypes.includes(file.type) ? 25 * 1024 * 1024 : 5 * 1024 * 1024;
  if (file.size > maxBytes) throw new Error(videoTypes.includes(file.type) ? "Background videos must be 25 MB or less." : "Background images must be 5 MB or less.");
}

async function uploadSiteMediaFile(file, label) {
  validateBackgroundFile(file);
  const extensions = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/webm": "webm"
  };
  const path = `${session.user.id}/${crypto.randomUUID()}.${extensions[file.type]}`;
  const { data, error } = await crislynSupabase.storage.from("site-media").upload(path, file, { cacheControl: "3600", upsert: false });
  if (error) {
    console.error(`Could not upload ${label}.`, error);
    if (error.code === "42501" || /row-level security/i.test(error.message || "")) {
      throw new Error(`Supabase blocked this upload. Run supabase-site-background.sql in Supabase SQL Editor and sign in as an administrator.`);
    }
    throw error;
  }
  return data.path;
}

function siteSettingUsesMediaPath(path, exceptKey) {
  if (!path) return false;
  return (exceptKey !== "background" && siteBackgroundSetting?.media_path === path)
    || (exceptKey !== "dashboard_hero" && dashboardHeroSetting?.media_path === path);
}

async function saveSiteMediaSetting(file, settingKey, currentSetting, settingLabel, updateSetting) {
  const mediaPath = await uploadSiteMediaFile(file, settingLabel);
  const mediaType = file.type.startsWith("video/") ? "video" : "image";
  const { error } = await crislynSupabase.from("site_settings").upsert({
    setting_key: settingKey,
    media_path: mediaPath,
    media_type: mediaType,
    updated_by: session.user.id,
    updated_at: new Date().toISOString()
  }, { onConflict: "setting_key" });
  if (error) {
    console.error(`Could not save the ${settingLabel} setting.`, error);
    const { error: cleanupError } = await crislynSupabase.storage.from("site-media").remove([mediaPath]);
    if (cleanupError) console.error(`Could not remove the unreferenced ${settingLabel} upload.`, cleanupError);
    if (error.code === "42501" || /row-level security/i.test(error.message || "")) {
      throw new Error(`Supabase blocked this change. Run supabase-site-background.sql and sign in with an administrator account.`);
    }
    throw error;
  }
  const previousPath = currentSetting?.media_path;
  updateSetting({ media_path: mediaPath, media_type: mediaType });
  if (settingKey === "background") {
    renderSiteBackgroundPreview();
    applyAtmosphereMedia();
  } else {
    renderDashboardHeroPreview();
    applyDashboardHeroPhoto();
  }
  if (previousPath && previousPath !== mediaPath && !siteSettingUsesMediaPath(previousPath, settingKey)) {
    const { error: cleanupError } = await crislynSupabase.storage.from("site-media").remove([previousPath]);
    if (cleanupError) {
      console.error(`The previous ${settingLabel} could not be removed.`, cleanupError);
      return `${settingLabel} saved, but the previous file remains in storage.`;
    }
  }
  return `${settingLabel} saved.`;
}

async function saveSiteBackground(file) {
  return saveSiteMediaSetting(
    file,
    "background",
    siteBackgroundSetting,
    "Website background",
    (setting) => { siteBackgroundSetting = setting; }
  );
}

function validateDashboardHeroPhoto(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a JPG, PNG, or WebP dashboard photo.");
  }
  if (file.size > 5 * 1024 * 1024) throw new Error("Dashboard photos must be 5 MB or less.");
}

async function saveDashboardHeroPhoto(file) {
  validateDashboardHeroPhoto(file);
  return saveSiteMediaSetting(
    file,
    "dashboard_hero",
    dashboardHeroSetting,
    "Dashboard photo",
    (setting) => { dashboardHeroSetting = setting; }
  );
}

async function clearSiteMediaSetting(settingKey, currentSetting, settingLabel, updateSetting) {
  if (!currentSetting?.media_path) return `${settingLabel} is already using its fallback.`;
  const previousPath = currentSetting.media_path;
  const { error } = await crislynSupabase.from("site_settings").delete().eq("setting_key", settingKey);
  if (error) {
    console.error(`Could not clear the ${settingLabel} setting.`, error);
    if (error.code === "42501" || /row-level security/i.test(error.message || "")) {
      throw new Error("Supabase blocked this change. Run supabase-site-background.sql and sign in with an administrator account.");
    }
    throw error;
  }
  updateSetting(null);
  if (settingKey === "background") {
    renderSiteBackgroundPreview();
    applyAtmosphereMedia();
  } else {
    renderDashboardHeroPreview();
    applyDashboardHeroPhoto();
  }
  if (!siteSettingUsesMediaPath(previousPath, settingKey)) {
    const { error: cleanupError } = await crislynSupabase.storage.from("site-media").remove([previousPath]);
    if (cleanupError) {
      console.error(`The old ${settingLabel} file could not be removed from storage.`, cleanupError);
      return `${settingLabel} cleared, but the old file remains in storage.`;
    }
  }
  return `${settingLabel} removed.`;
}

async function logout() {
  const { error } = await crislynSupabase.auth.signOut();
  if (error) {
    showToast(error.message);
    return;
  }
  session = null;
  profile = null;
  updateAuthUI();
  window.location.href = "login.html";
}

function buildMonitoringForm(treeId = selectedTree?.id) {
  if (!trees.length) return '<div class="empty-state">Create a registered tree before adding monitoring records.</div>';
  const defaultTreeId = treeId || trees[0].id;
  return `<form class="panel entry-form" id="monitoring-form">
    <div class="form-heading"><div><p class="eyebrow">New inspection</p><h2>Record tree monitoring</h2></div><button class="close-form" type="button" aria-label="Close monitoring editor">×</button></div>
    <div class="form-fields">
      <label>Tree<select name="tree_id" required>${trees.map((tree) => `<option value="${tree.id}" ${tree.id === defaultTreeId ? "selected" : ""}>${escapeText(tree.tree_number)} — ${escapeText(tree.common_name || "Unnamed")}</option>`).join("")}</select></label>
      <label>Observation date<input name="observation_date" type="date" required></label>
      <label>Leaf count<input name="leaf_count" type="number" min="0" step="1"></label>
      <label>Tree height (metres)<input name="tree_height" type="number" min="0" step="0.01"></label>
      <label>Trunk diameter (cm)<input name="trunk_diameter" type="number" min="0" step="0.01"></label>
      <label>Leaf condition<input name="leaf_condition" type="text" maxlength="100"></label>
      <label>Health status<select name="overall_condition" required>${healthStatusOptions()}</select></label>
      <label>Weather event<select name="weather_event">${weatherEventOptions()}</select></label>
      <label class="wide-field">Observations<textarea name="observations" rows="4" maxlength="2000"></textarea></label>
      <label class="wide-field">Observation photograph<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"><small class="upload-hint">JPG, PNG, or WebP; up to 5 MB.</small></label>
      <label class="wide-field inline-check"><input name="weather_is_simulated" type="checkbox"> Mark weather event as simulated, not historical</label>
      <label class="wide-field inline-check"><input name="is_estimated" type="checkbox"> Mark as estimated/sample data until verified in the field</label>
    </div><button class="button button-primary" type="submit">Save monitoring record</button>
  </form>`;
}

function buildStoryForm(story = null) {
  const currentPhoto = projectPhotoUrl("story-images", story?.image_url);
  return `<form class="panel entry-form" id="story-form" data-story-id="${escapeText(story?.id || "")}">
    <div class="form-heading"><div><p class="eyebrow">Community story</p><h2>${story ? "Edit story" : "Publish a story"}</h2></div><button class="close-form" type="button" aria-label="Close story editor">×</button></div>
    <div class="form-fields"><label class="wide-field">Story title<input name="title" type="text" value="${escapeText(story?.title || "")}" required maxlength="120"></label><label class="wide-field">Story content<textarea name="content" rows="6" required maxlength="5000">${escapeText(story?.content || "")}</textarea></label><label class="wide-field">Story image<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"><small class="upload-hint">JPG, PNG, or WebP; up to 5 MB. Leave empty to keep the current image.${currentPhoto ? ` <a href="${escapeText(currentPhoto)}" target="_blank" rel="noopener noreferrer">Open current image</a>.` : ""}</small></label></div>
    <button class="button button-primary" type="submit">${story ? "Save story" : "Publish story"}</button>
  </form>`;
}

function showProfileForm(target, inProfileDetail = false) {
  if (!target) {
    showToast("That contributor profile could not be found.");
    return;
  }
  const wrapper = document.querySelector(inProfileDetail ? "#profile-detail-form-wrap" : "#profile-form-wrap");
  const returnFocus = document.activeElement;
  wrapper.innerHTML = buildProfileForm(target);
  const form = wrapper.querySelector("#profile-form");
  if (form) form.profileEditorReturnFocus = returnFocus;
  wrapper.scrollIntoView({ behavior: "smooth", block: "start" });
}

function buildProfileForm(target = profile) {
  const profilePicture = projectPhotoUrl("profile-pictures", target?.profile_picture);
  const coverPhoto = projectPhotoUrl("profile-covers", target?.cover_photo);
  const coverPosition = profileImagePosition(target?.cover_position);
  const picturePosition = profileImagePosition(target?.profile_picture_position);
  const positionOptions = (selected) => profileImagePositions.map((value) => `<option value="${value}" ${selected === value ? "selected" : ""}>${value === "50% 50%" ? "Center" : value === "50% 25%" ? "Upper area" : value === "50% 75%" ? "Lower area" : value === "25% 50%" ? "Left area" : "Right area"}</option>`).join("");
  const contributionTrees = trees.filter((tree) => tree.planted_by === target?.id);
  const fallbackRole = profileRoleLabel(target);
  const cameraIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h3l1.5-2h8L18 7h2v12H4z"/><circle cx="12" cy="13" r="3"/></svg>';
  const treeCards = contributionTrees.length
    ? contributionTrees.map((tree) => {
      const image = treePhotoUrl(tree);
      const story = treeStories.find((item) => item.tree_id === tree.id);
      return `<article class="profile-tree-card">${image ? `<img src="${escapeText(image)}" alt="Photograph of ${escapeText(tree.common_name || "contributed tree")}" loading="lazy">` : '<div class="profile-tree-image-placeholder" aria-hidden="true"><svg><use href="#i-leaf"/></svg></div>'}<div><p class="profile-tree-number">${escapeText(tree.tree_number || "Tree contribution")}</p><h4>${escapeText(tree.common_name || "Tree name not recorded")}</h4><p class="profile-tree-scientific"><em>${escapeText(tree.scientific_name || "Scientific name not recorded")}</em></p><p class="profile-tree-description">${escapeText(tree.description || story?.content || "No contribution description has been added.")}</p></div></article>`;
    }).join("")
    : '<p class="profile-tree-empty">No tree contributions are linked to this profile yet.</p>';
  return `<div class="profile-editor-backdrop" data-profile-backdrop>
    <form class="profile-editor-dialog entry-form" id="profile-form" role="dialog" aria-modal="true" aria-labelledby="profile-editor-title">
      <header class="profile-editor-header">
        <div class="profile-editor-heading">
          <span class="profile-editor-overline">Community profile</span>
          <h2 id="profile-editor-title">Edit profile</h2>
          <p>Shape how this contributor appears to the community.</p>
        </div>
        <button class="close-form profile-editor-close" type="button" aria-label="Close profile editor">×</button>
      </header>
      <div class="profile-editor-scroll">
        <div class="profile-editor-grid">
          <main class="profile-editor-main">
            <section class="profile-editor-section" aria-labelledby="profile-personal-heading">
              <div class="profile-section-heading"><span class="profile-section-icon"><svg><use href="#i-users"/></svg></span><div><h3 id="profile-personal-heading">Personal information</h3><p>Introduce yourself and your connection to the community.</p></div></div>
              <div class="form-fields profile-edit-fields">
                <label>Full name<input name="full_name" value="${escapeText(target?.full_name || "")}" required maxlength="100" autocomplete="name" aria-describedby="profile-name-error"><small id="profile-name-error" class="profile-field-error" hidden>Please enter a name.</small></label>
                <label>Community role <span class="optional-label">public label</span><input name="community_role" value="${escapeText(target?.community_role || "")}" maxlength="80" placeholder="${escapeText(fallbackRole)}"><small class="upload-hint">This display label does not change account permissions.</small></label>
                <label>Location<input name="location" value="${escapeText(target?.location || "")}" maxlength="150" autocomplete="address-level2" placeholder="City or community"></label>
                <label>Interests<input name="tree_interests" value="${escapeText(target?.tree_interests || "")}" maxlength="300" placeholder="Native plants, tree care..."></label>
                <label class="wide-field">Biography<textarea name="bio" rows="4" maxlength="1500" placeholder="A short introduction for your community profile." aria-describedby="profile-bio-count">${escapeText(target?.bio || "")}</textarea><small class="profile-character-count" id="profile-bio-count"><span data-character-count="bio">${String(target?.bio || "").length}</span> / 1,500 characters</small></label>
                <label class="wide-field">Why I participate<textarea name="participation_reason" rows="3" maxlength="1500" placeholder="What motivates your contribution?">${escapeText(target?.participation_reason || "")}</textarea></label>
              </div>
            </section>
            <section class="profile-editor-section" aria-labelledby="profile-photos-heading">
              <div class="profile-section-heading"><span class="profile-section-icon"><svg><use href="#i-leaf"/></svg></span><div><h3 id="profile-photos-heading">Profile photographs</h3><p>Choose clear images that help the community recognize this contributor.</p></div></div>
              <div class="profile-upload-grid">
                <div class="profile-upload-card">
                  <div class="profile-upload-title"><span>Profile picture</span><span class="optional-label">Optional</span></div>
                  <div class="profile-dropzone" data-dropzone="picture" role="group" tabindex="0" aria-label="Choose or drop a profile picture">
                    ${cameraIcon}<strong>Drop a photo here</strong><span>or <button class="profile-browse-button" type="button" data-browse-file="photo">browse photos</button></span>
                    <small>JPG, PNG or WebP · up to 5 MB</small>
                  </div>
                  <input class="profile-file-input" name="photo" type="file" accept="image/jpeg,image/png,image/webp" tabindex="-1" aria-hidden="true">
                  <p class="profile-file-name" data-file-name="picture">No new photo selected</p>
                  <label class="profile-select-label">Picture framing<select name="profile_picture_position">${positionOptions(picturePosition)}</select></label>
                  <label class="profile-remove-row"><input name="remove_profile_picture" type="checkbox" ${profilePicture ? "" : "disabled"}><span>Remove current picture when saved</span></label>
                  <small class="profile-field-error" data-file-error="picture" role="alert" hidden></small>
                </div>
                <div class="profile-upload-card">
                  <div class="profile-upload-title"><span>Cover photo</span><span class="optional-label">Optional</span></div>
                  <div class="profile-dropzone" data-dropzone="cover" role="group" tabindex="0" aria-label="Choose or drop a cover photo">
                    ${cameraIcon}<strong>Drop a photo here</strong><span>or <button class="profile-browse-button" type="button" data-browse-file="cover_photo_file">browse photos</button></span>
                    <small>JPG, PNG or WebP · up to 5 MB</small>
                  </div>
                  <input class="profile-file-input" name="cover_photo_file" type="file" accept="image/jpeg,image/png,image/webp" tabindex="-1" aria-hidden="true">
                  <p class="profile-file-name" data-file-name="cover">No new photo selected</p>
                  <label class="profile-select-label">Cover framing<select name="cover_position">${positionOptions(coverPosition)}</select></label>
                  <label class="profile-remove-row"><input name="remove_cover_photo" type="checkbox" ${coverPhoto ? "" : "disabled"}><span>Remove current cover when saved</span></label>
                  <small class="profile-field-error" data-file-error="cover" role="alert" hidden></small>
                </div>
              </div>
            </section>
            <section class="profile-editor-section" aria-labelledby="profile-trees-heading">
              <div class="profile-section-heading"><span class="profile-section-icon"><svg><use href="#i-pin"/></svg></span><div><h3 id="profile-trees-heading">Tree contributions</h3><p>These records are linked to this contributor and can’t be changed here.</p></div></div>
              <div class="profile-tree-list">${treeCards}</div>
              <p class="profile-tree-management-note">To change tree assignments or contribution details, use the Trees section.</p>
            </section>
          </main>
          <aside class="profile-preview-aside" aria-label="Live public profile preview">
            <div class="profile-preview-heading"><div><span class="profile-editor-overline">Live preview</span><h3>Public profile</h3></div><span class="profile-public-badge">Visible to visitors</span></div>
            <article class="profile-live-card">
              <div class="profile-live-cover-frame">
                <div class="profile-live-cover profile-edit-preview" data-profile-preview="cover" data-existing-url="${escapeText(coverPhoto)}">
                  ${coverPhoto ? `<img src="${escapeText(coverPhoto)}" alt="Cover photo preview" style="object-position:${coverPosition}">` : '<div class="profile-cover-placeholder" aria-hidden="true"></div>'}
                </div>
                <button class="profile-image-action profile-cover-action" type="button" data-browse-file="cover_photo_file" aria-label="Change cover photo">${cameraIcon}<span>Change cover</span></button>
              </div>
              <div class="profile-live-content">
                <div class="profile-live-avatar-wrap">
                  <div class="profile-live-avatar profile-edit-preview" data-profile-preview="picture" data-existing-url="${escapeText(profilePicture)}" data-initials="${escapeText(initials(target?.full_name))}">
                    ${profilePicture ? `<img src="${escapeText(profilePicture)}" alt="Profile picture preview" style="object-position:${picturePosition}">` : `<span class="avatar-placeholder">${escapeText(initials(target?.full_name))}</span>`}
                  </div>
                  <button class="profile-image-action profile-avatar-action" type="button" data-browse-file="photo" aria-label="Change profile picture">${cameraIcon}</button>
                </div>
                <div class="profile-live-identity">
                  <span class="profile-live-role" data-live-profile="role">${escapeText(target?.community_role?.trim() || fallbackRole)}</span>
                  <h3 data-live-profile="name">${escapeText(target?.full_name || "Community member")}</h3>
                  <p class="profile-live-location"><svg><use href="#i-pin"/></svg><span data-live-profile="location">${escapeText(target?.location || "Location not shared")}</span></p>
                </div>
                <p class="profile-live-bio" data-live-profile="bio">${escapeText(target?.bio || "No biography provided.")}</p>
                <div class="profile-live-interest"><span>Interests</span><p data-live-profile="interests">${escapeText(target?.tree_interests || "Not specified")}</p></div>
                <div class="profile-live-reason" data-live-reason-wrap ${target?.participation_reason ? "" : "hidden"}><span>Why I participate</span><p data-live-profile="reason">${escapeText(target?.participation_reason || "")}</p></div>
              </div>
            </article>
            <p class="profile-preview-note">Changes appear here immediately and are only published when you save.</p>
          </aside>
        </div>
      </div>
      <input type="hidden" name="profile_id" value="${escapeText(target?.id || session?.user?.id || "")}">
      <footer class="profile-form-footer">
        <div class="profile-save-status">
          <div class="profile-upload-feedback" role="status" aria-live="polite"></div>
          <div class="profile-upload-progress" hidden><span></span></div>
        </div>
        <div class="profile-form-actions"><button class="button profile-cancel close-form" type="button">Cancel</button><button class="button button-primary profile-save-button" type="submit"><span class="profile-save-spinner" aria-hidden="true"></span><span>Save changes</span></button></div>
      </footer>
    </form>
  </div>`;
}

function buildTreeForm(tree = null) {
  const treeStory = tree ? treeStories.find((story) => story.tree_id === tree.id) : null;
  const selectedContributor = tree?.planted_by || treeStory?.profile_id || "";
  const plantingAddress = parsePlantingAddress(tree?.planting_address);
  const treeImage = tree ? projectPhotoUrl("tree-images", tree.tree_image) || treePhotoUrl(tree) : "";
  const coverImage = projectPhotoUrl("tree-images", tree?.cover_image);
  const coverPreview = coverImage || treeImage;
  const treeImagePosition = profileImagePosition(tree?.tree_image_position);
  const coverImagePosition = profileImagePosition(tree?.cover_image_position);
  const treeId = tree?.id || "";
  const monitoringStats = tree ? treeMonitoringStats(tree.id) : null;
  const latestHealth = monitoringStats?.latestRecord?.overall_condition || "";
  const positionOptions = (selected) => profileImagePositions.map((value) => `<option value="${value}" ${selected === value ? "selected" : ""}>${value === "50% 50%" ? "Center" : value === "50% 25%" ? "Upper area" : value === "50% 75%" ? "Lower area" : value === "25% 50%" ? "Left area" : "Right area"}</option>`).join("");
  const cameraIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h3l1.5-2h8L18 7h2v12H4z"/><circle cx="12" cy="13" r="3"/></svg>';
  const treePhotoUpload = `<div class="profile-upload-card">
    <div class="profile-upload-title"><span>Tree photograph</span><span class="optional-label">Optional</span></div>
    <div class="profile-dropzone tree-dropzone" data-tree-dropzone="photo" role="group" tabindex="0" aria-label="Choose or drop a tree photograph"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h3l1.5-2h8L18 7h2v12H4z"/><circle cx="12" cy="13" r="3"/></svg><strong>Drop a tree photo here</strong><span>or <button class="profile-browse-button" type="button" data-tree-browse-file="tree_photo">browse photos</button></span><small>JPG, PNG or WebP · up to 5 MB</small></div>
    <input class="profile-file-input" name="tree_photo" type="file" accept="image/jpeg,image/png,image/webp" tabindex="-1" aria-hidden="true">
    <p class="profile-file-name" data-tree-file-name="photo">No new photo selected</p>
    <label class="profile-select-label">Photo framing<select name="tree_image_position">${positionOptions(treeImagePosition)}</select></label>
    <label class="profile-remove-row"><input name="remove_tree_photo" type="checkbox" ${tree?.tree_image ? "" : "disabled"}><span>Remove current tree photo when saved</span></label>
    <small class="profile-field-error" data-tree-file-error="photo" role="alert" hidden></small>
  </div>`;
  const coverUpload = `<div class="profile-upload-card">
    <div class="profile-upload-title"><span>Tree cover photo</span><span class="optional-label">Optional</span></div>
    <div class="profile-dropzone tree-dropzone" data-tree-dropzone="cover" role="group" tabindex="0" aria-label="Choose or drop a tree cover photo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h3l1.5-2h8L18 7h2v12H4z"/><circle cx="12" cy="13" r="3"/></svg><strong>Drop a cover photo here</strong><span>or <button class="profile-browse-button" type="button" data-tree-browse-file="cover_photo_file">browse photos</button></span><small>Use a real photograph of this tree · up to 5 MB</small></div>
    <input class="profile-file-input" name="cover_photo_file" type="file" accept="image/jpeg,image/png,image/webp" tabindex="-1" aria-hidden="true">
    <p class="profile-file-name" data-tree-file-name="cover">No new photo selected</p>
    <label class="profile-select-label">Cover framing<select name="cover_image_position">${positionOptions(coverImagePosition)}</select></label>
    <label class="profile-remove-row"><input name="remove_cover_image" type="checkbox" ${tree?.cover_image ? "" : "disabled"}><span>Remove current cover when saved</span></label>
    <small class="profile-field-error" data-tree-file-error="cover" role="alert" hidden></small>
  </div>`;
  const galleryPhotos = treePhotos.filter((photo) => photo.tree_id === treeId && photo.photo_url).length;
  const galleryUpload = `<div class="profile-upload-card tree-gallery-upload">
    <div class="profile-upload-title"><span>Planting and gallery photographs</span><span class="optional-label">${galleryPhotos} saved</span></div>
    <div class="profile-dropzone tree-dropzone" data-tree-dropzone="gallery" role="group" tabindex="0" aria-label="Choose or drop additional tree photographs"><svg><use href="#i-plus"/></svg><strong>Drop additional photographs here</strong><span>or <button class="profile-browse-button" type="button" data-tree-browse-file="photos">browse photos</button></span><small>JPG, PNG or WebP · up to 5 MB each</small></div>
    <input class="profile-file-input" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple tabindex="-1" aria-hidden="true">
    <p class="profile-file-name" data-tree-file-name="gallery">No new photographs selected</p>
    <small class="profile-field-error" data-tree-file-error="gallery" role="alert" hidden></small>
  </div>`;
  const contributorOptions = `<option value="" ${selectedContributor ? "" : "selected"}>Not recorded</option>${profiles.map((person) => `<option value="${escapeText(person.id)}" ${person.id === selectedContributor ? "selected" : ""}>${escapeText(person.full_name)}${person.is_archived ? " (archived)" : ""}</option>`).join("")}`;
  return `<div class="profile-editor-backdrop tree-editor-backdrop" data-tree-editor-backdrop>
    <form class="profile-editor-dialog entry-form tree-editor-dialog" id="tree-form" data-tree-id="${escapeText(treeId)}" role="dialog" aria-modal="true" aria-labelledby="tree-editor-title">
      <header class="profile-editor-header">
        <div class="profile-editor-heading"><span class="profile-editor-overline">Tree record</span><h2 id="tree-editor-title">${tree ? "Edit tree profile" : "Add a tree profile"}</h2><p>Keep species, planting, and monitoring information connected.</p></div>
        <button class="close-form profile-editor-close tree-editor-close" type="button" aria-label="Close tree editor">×</button>
      </header>
      <div class="profile-editor-scroll">
        <div class="profile-editor-grid tree-editor-grid">
          <main class="profile-editor-main tree-editor-main">
            <section class="profile-editor-section" aria-labelledby="tree-identification-heading">
              <div class="profile-section-heading"><span class="profile-section-icon"><svg><use href="#i-leaf"/></svg></span><div><h3 id="tree-identification-heading">Tree identification</h3><p>Species and public description for this contribution.</p></div></div>
              <div class="form-fields profile-edit-fields">
                <label>Tree ID<input name="tree_number" value="${escapeText(tree?.tree_number || "")}" required maxlength="30" placeholder="Tree No. 003"></label>
                <label>Common name<input name="common_name" value="${escapeText(tree?.common_name || "")}" maxlength="120" placeholder="Common name"></label>
                <label>Scientific name<input name="scientific_name" value="${escapeText(tree?.scientific_name || "")}" maxlength="120" placeholder="Scientific name"></label>
                <label>Family<input name="family" value="${escapeText(tree?.family || "")}" maxlength="120" placeholder="Botanical family"></label>
                <label>Tree category<input name="tree_category" value="${escapeText(tree?.tree_category || "")}" maxlength="120" placeholder="Category, if documented"></label>
                <label>Tree classification<input name="tree_classification" value="${escapeText(tree?.tree_classification || "")}" maxlength="200" placeholder="Classification, if documented"></label>
                <label class="wide-field">Associated contributor<select name="planted_by">${contributorOptions}</select><small class="upload-hint">The contributor remains linked to this tree and its personal story; leave unassigned if unknown.</small></label>
                <label class="wide-field">Tree description<textarea name="description" rows="4" maxlength="3000" placeholder="Describe this tree contribution using verified information.">${escapeText(tree?.description || "")}</textarea></label>
              </div>
            </section>
            <section class="profile-editor-section" aria-labelledby="tree-photos-heading">
              <div class="profile-section-heading"><span class="profile-section-icon">${cameraIcon}</span><div><h3 id="tree-photos-heading">Tree photographs</h3><p>Use original photographs. A cover photo is used as the main banner.</p></div></div>
              <div class="profile-upload-grid tree-upload-grid">${treePhotoUpload}${coverUpload}</div>
              <div class="tree-gallery-section">${galleryUpload}</div>
            </section>
            <section class="profile-editor-section" aria-labelledby="tree-botanical-heading">
              <div class="profile-section-heading"><span class="profile-section-icon"><svg><use href="#i-leaf"/></svg></span><div><h3 id="tree-botanical-heading">Botanical information</h3><p>Record observed or sourced characteristics; leave unknown details blank.</p></div></div>
              <div class="form-fields profile-edit-fields">
                <label class="wide-field">Botanical characteristics<textarea name="botanical_characteristics" rows="3" maxlength="2000" placeholder="Document verified botanical characteristics.">${escapeText(tree?.botanical_characteristics || "")}</textarea></label>
                <label class="wide-field">Leaf characteristics<textarea name="leaf_characteristics" rows="3" maxlength="1500" placeholder="Describe documented leaf features.">${escapeText(tree?.leaf_characteristics || "")}</textarea></label>
                <label class="wide-field">Growth requirements<textarea name="growth_requirements" rows="3" maxlength="1500" placeholder="Add sourced growing requirements, if available.">${escapeText(tree?.growth_requirements || "")}</textarea></label>
                <label>Native or introduced status<input name="origin_status" value="${escapeText(tree?.origin_status || "")}" maxlength="120" placeholder="Not recorded"></label>
              </div>
            </section>
            <section class="profile-editor-section" aria-labelledby="tree-planting-heading">
              <div class="profile-section-heading"><span class="profile-section-icon"><svg><use href="#i-pin"/></svg></span><div><h3 id="tree-planting-heading">Planting information</h3><p>Only enter planting details that have been confirmed.</p></div></div>
              <div class="form-fields profile-edit-fields">
                <label>Planting date<input name="date_planted" type="date" value="${escapeText(tree?.date_planted || "")}"></label>
                <label>Site name / general location<input name="planting_location" value="${escapeText(tree?.planting_location || "")}" maxlength="200" placeholder="School garden, if known"></label>
                <label>Barangay<input name="address_barangay" value="${escapeText(plantingAddress.barangay)}" maxlength="160" placeholder="Barangay, if known"></label>
                <label>Municipality or city<input name="address_city" value="${escapeText(plantingAddress.city)}" maxlength="160" placeholder="City or municipality"></label>
                <label>Province<input name="address_province" value="${escapeText(plantingAddress.province)}" maxlength="160" placeholder="Province"></label>
                <label>Country<input name="address_country" value="${escapeText(plantingAddress.country)}" maxlength="120" placeholder="Country"></label>
                <label class="wide-field">Other planting address details<input name="address_other" value="${escapeText(plantingAddress.other)}" maxlength="400" placeholder="Street, campus, or additional locality details"></label>
                <label class="wide-field">Additional location description<textarea name="location_description" rows="2" maxlength="1000" placeholder="Describe the planting spot without adding unverified details.">${escapeText(tree?.location_description || "")}</textarea></label>
                <label>Latitude<input name="latitude" type="text" inputmode="decimal" value="${escapeText(tree?.latitude ?? "")}" placeholder="14.123456" aria-describedby="tree-coordinates-help tree-coordinates-error"></label>
                <label>Longitude<input name="longitude" type="text" inputmode="decimal" value="${escapeText(tree?.longitude ?? "")}" placeholder="120.123456" aria-describedby="tree-coordinates-help tree-coordinates-error"></label>
                <small class="upload-hint wide-field" id="tree-coordinates-help">Enter both coordinates, or leave both blank. Click the exact planting point on the map or paste a Google Maps URL below; no location is selected automatically.</small>
                <small class="profile-field-error wide-field" id="tree-coordinates-error" data-tree-coordinates-error role="alert" hidden></small>
                <div class="tree-location-picker wide-field">
                  <div class="tree-location-link-row">
                    <label>Paste a Google Maps URL<input name="google_maps_url" type="text" inputmode="url" value="${escapeText(tree?.google_maps_url || "")}" maxlength="2000" placeholder="https://maps.google.com/..."></label>
                    <button class="button button-outline" type="button" data-location-use-url>Use coordinates from link</button>
                  </div>
                  <p class="upload-hint" data-location-editor-status role="status" aria-live="polite">Click the map to place or move this tree’s marker. Map clicks do not save until you submit the tree form.</p>
                  <div class="tree-location-editor-map" data-tree-location-editor-map role="region" aria-label="Select this tree's planting location on the OpenStreetMap map"></div>
                  <div class="tree-location-map-actions">
                    <button class="button button-outline" type="button" data-location-clear>Clear coordinates and map link</button>
                    <a class="button button-outline" data-location-address-search target="_blank" rel="noopener noreferrer" hidden>Search address in Google Maps</a>
                  </div>
                  <small class="upload-hint">OpenStreetMap is used for the interactive picker. Google Maps links open separately and do not require a Google Maps API key.</small>
                </div>
                <label class="wide-field">Planting description<textarea name="planting_description" rows="3" maxlength="2000" placeholder="Document planting details without estimating missing information.">${escapeText(tree?.planting_description || "")}</textarea></label>
              </div>
            </section>
            <section class="profile-editor-section" aria-labelledby="tree-story-heading">
              <div class="profile-section-heading"><span class="profile-section-icon"><svg><use href="#i-chat"/></svg></span><div><h3 id="tree-story-heading">Why I chose this tree</h3><p>This story stays linked to the selected contributor and this tree.</p></div></div>
              <label class="tree-rich-text-label">Contributor’s explanation<textarea name="story" rows="5" maxlength="2000" placeholder="Preserve the contributor’s own words.">${escapeText(treeStory?.content || "")}</textarea><small class="profile-character-count"><span data-tree-character-count="story">${String(treeStory?.content || "").length}</span> / 2,000 characters</small></label>
              ${treeStory ? `<label class="profile-remove-row tree-story-remove"><input name="remove_story" type="checkbox"><span>Remove this personal story</span></label>` : ""}
              <blockquote class="tree-story-live-preview" data-tree-preview="story">${escapeText(treeStory?.content || "The contributor’s story will preview here.")}</blockquote>
            </section>
            <section class="profile-editor-section" aria-labelledby="tree-environment-heading">
              <div class="profile-section-heading"><span class="profile-section-icon"><svg><use href="#i-leaf"/></svg></span><div><h3 id="tree-environment-heading">Environmental importance</h3><p>Keep benefits evidence-based and aligned with the STS sections.</p></div></div>
              <div class="form-fields profile-edit-fields">
                <label class="wide-field">Environmental benefits<textarea name="environmental_benefits" rows="3" maxlength="2000" placeholder="Add supported environmental benefits.">${escapeText(tree?.environmental_benefits || "")}</textarea></label>
                <label class="wide-field">Ecological importance<textarea name="ecological_importance" rows="3" maxlength="2000" placeholder="Document ecological importance with sources where possible.">${escapeText(tree?.ecological_importance || "")}</textarea></label>
                <label class="wide-field">Community benefits<textarea name="community_benefits" rows="3" maxlength="2000" placeholder="Describe documented community benefits.">${escapeText(tree?.community_benefits || "")}</textarea></label>
                <label class="wide-field">Biodiversity<textarea name="biodiversity" rows="3" maxlength="2000" placeholder="Record supported biodiversity information.">${escapeText(tree?.biodiversity || "")}</textarea></label>
                <label class="wide-field">Sustainability<textarea name="sustainability" rows="3" maxlength="2000" placeholder="Add relevant sustainability information.">${escapeText(tree?.sustainability || "")}</textarea></label>
                <label class="wide-field">SDG alignment<textarea name="sdg_alignment" rows="2" maxlength="1000" placeholder="Relevant goals, such as SDG 13 or SDG 15, with context.">${escapeText(tree?.sdg_alignment || "")}</textarea></label>
                <label class="wide-field">Scientific references<textarea name="science_references" rows="3" maxlength="2000" placeholder="Reference titles, authors, dates, and URLs">${escapeText(tree?.science_references || "")}</textarea></label>
              </div>
            </section>
          </main>
          <aside class="profile-preview-aside tree-preview-aside" aria-label="Live public tree profile preview">
            <div class="profile-preview-heading"><div><span class="profile-editor-overline">Live preview</span><h3>Public tree profile</h3></div><span class="profile-public-badge">Tree details</span></div>
            <article class="profile-live-card tree-live-card">
              <div class="profile-live-cover-frame">
                <div class="profile-live-cover tree-live-cover" data-tree-preview="cover" data-existing-url="${escapeText(coverImage)}" data-fallback-url="${escapeText(treeImage)}">
                ${coverPreview ? `<img src="${escapeText(coverPreview)}" alt="Tree cover preview" style="object-position:${coverImagePosition}">` : '<div class="profile-cover-placeholder" aria-hidden="true"></div>'}
                </div>
                <button class="profile-image-action profile-cover-action" type="button" data-tree-browse-file="cover_photo_file" aria-label="Change tree cover photo">${cameraIcon}<span>Change cover</span></button>
              </div>
              <div class="profile-live-content tree-live-content">
                <div class="profile-live-avatar-wrap">
                  <div class="profile-live-avatar tree-live-avatar" data-tree-preview="photo" data-existing-url="${escapeText(treeImage)}">
                  ${treeImage ? `<img src="${escapeText(treeImage)}" alt="Tree photograph preview" style="object-position:${treeImagePosition}">` : '<svg><use href="#i-leaf"/></svg>'}
                  </div>
                  <button class="profile-image-action profile-avatar-action" type="button" data-tree-browse-file="tree_photo" aria-label="Change tree photograph">${cameraIcon}</button>
                </div>
                <div class="profile-live-identity">
                  <span class="profile-live-role tree-preview-status" data-tree-live="status">${latestHealth ? `Latest recorded condition: ${escapeText(latestHealth)}` : "No recorded health status"}</span>
                  <h3 data-tree-live="common-name">${escapeText(tree?.common_name || "Unnamed tree")}</h3>
                  <p class="profile-live-location"><em data-tree-live="scientific-name">${escapeText(tree?.scientific_name || "Scientific name not recorded")}</em></p>
                  <p class="tree-live-id">Tree ID <strong data-tree-live="tree-number">${escapeText(tree?.tree_number || "Not assigned")}</strong></p>
                  <p class="tree-live-contributor">Contributor <strong data-tree-live="contributor">${escapeText(profiles.find((person) => person.id === selectedContributor)?.full_name || "Not recorded")}</strong></p>
                </div>
                <p class="profile-live-bio" data-tree-live="description">${escapeText(tree?.description || "No description has been added.")}</p>
                <dl class="tree-live-facts">
                  <div><dt>Planting date</dt><dd data-tree-live="planting-date">${escapeText(tree?.date_planted ? formatDate(tree.date_planted) : "Not recorded")}</dd></div>
                  <div><dt>Location</dt><dd data-tree-live="planting-location">${escapeText(tree?.planting_location || "Not recorded")}</dd></div>
                  <div><dt>Category</dt><dd data-tree-live="category">${escapeText(tree?.tree_category || "Not recorded")}</dd></div>
                  <div><dt>Classification</dt><dd data-tree-live="classification">${escapeText(tree?.tree_classification || "Not recorded")}</dd></div>
                  <div><dt>Family</dt><dd data-tree-live="family">${escapeText(tree?.family || "Not recorded")}</dd></div>
                  <div><dt>Origin status</dt><dd data-tree-live="origin">${escapeText(tree?.origin_status || "Not recorded")}</dd></div>
                  <div><dt>Botanical information</dt><dd data-tree-live="botanical">${escapeText(tree?.botanical_characteristics || "Not recorded")}</dd></div>
                  <div><dt>Leaf characteristics</dt><dd data-tree-live="leaf">${escapeText(tree?.leaf_characteristics || "Not recorded")}</dd></div>
                  <div><dt>Growth requirements</dt><dd data-tree-live="growth">${escapeText(tree?.growth_requirements || "Not recorded")}</dd></div>
                  <div><dt>Planting description</dt><dd data-tree-live="planting-description">${escapeText(tree?.planting_description || "Not recorded")}</dd></div>
                  <div><dt>Environmental benefits</dt><dd data-tree-live="environmental">${escapeText(tree?.environmental_benefits || "Not recorded")}</dd></div>
                  <div><dt>Ecological importance</dt><dd data-tree-live="ecological">${escapeText(tree?.ecological_importance || "Not recorded")}</dd></div>
                  <div><dt>Community benefits</dt><dd data-tree-live="community">${escapeText(tree?.community_benefits || "Not recorded")}</dd></div>
                  <div><dt>Biodiversity</dt><dd data-tree-live="biodiversity">${escapeText(tree?.biodiversity || "Not recorded")}</dd></div>
                  <div><dt>Sustainability</dt><dd data-tree-live="sustainability">${escapeText(tree?.sustainability || "Not recorded")}</dd></div>
                  <div><dt>SDG alignment</dt><dd data-tree-live="sdg">${escapeText(tree?.sdg_alignment || "Not recorded")}</dd></div>
                </dl>
                <div class="tree-live-story"><span>Why I chose this tree</span><p data-tree-live="story">${escapeText(treeStory?.content || "The contributor’s story will preview here.")}</p></div>
              </div>
            </article>
            <div class="tree-preview-monitoring">${treeMonitoringPreviewMarkup(treeId)}</div>
            <div class="tree-preview-actions">${treeId ? `<button class="button button-outline" type="button" data-tree-view-public="${escapeText(treeId)}">View public tree profile</button>` : ""}</div>
            <p class="profile-preview-note">Preview updates as you edit. Changes are published only after saving.</p>
          </aside>
        </div>
      </div>
      <footer class="profile-form-footer">
        <div class="profile-save-status"><div class="profile-upload-feedback" role="status" aria-live="polite"></div><div class="profile-upload-progress" hidden><span></span></div></div>
        <div class="profile-form-actions"><button class="button profile-cancel close-form" type="button">Cancel</button><button class="button button-primary profile-save-button" type="submit"><span class="profile-save-spinner" aria-hidden="true"></span><span>Save changes</span></button></div>
      </footer>
    </form>
  </div>`;
}

function initEvents() {
  const dashboardFilterControls = [
    ["#dashboard-date-from", "from"],
    ["#dashboard-date-to", "to"],
    ["#dashboard-filter-species", "species"],
    ["#dashboard-filter-contributor", "contributor"],
    ["#dashboard-filter-status", "status"]
  ];
  dashboardFilterControls.forEach(([selector, key]) => {
    const control = document.querySelector(selector);
    control.addEventListener("change", () => {
      dashboardFilters[key] = control.value;
      renderStats();
      renderDashboardAnalytics();
    });
  });
  document.querySelector("#dashboard-reset-filters").addEventListener("click", () => {
    dashboardFilters = { from: "", to: "", species: "all", contributor: "all", status: "all" };
    dashboardFilterControls.forEach(([selector, key]) => {
      const control = document.querySelector(selector);
      control.value = dashboardFilters[key];
    });
    renderStats();
    renderDashboardAnalytics();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const expandedCard = document.querySelector(".analytics-card.is-expanded");
    if (!expandedCard) return;
    const button = expandedCard.querySelector("[data-expand-chart]");
    expandedCard.classList.remove("is-expanded");
    button?.setAttribute("aria-expanded", "false");
    if (button) button.textContent = "Expand chart";
    document.body.classList.remove("dashboard-chart-expanded");
  });
  document.querySelectorAll("[data-section]").forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    activateSection(link.dataset.section);
  }));
  window.addEventListener("popstate", () => showCurrentRoute(true));
  window.addEventListener("hashchange", () => showCurrentRoute(true));
  document.querySelector("#menu-toggle").addEventListener("click", () => document.body.classList.toggle("sidebar-open"));
  document.querySelector("#mobile-backdrop").addEventListener("click", () => document.body.classList.remove("sidebar-open"));
  document.querySelector("#auth-link").addEventListener("click", (event) => {
    if (session) {
      event.preventDefault();
      logout();
    }
  });
  document.querySelector("#logout-button").addEventListener("click", logout);
  document.querySelectorAll(".requires-auth").forEach((button) => button.addEventListener("click", () => {
    if (!requireAuth()) return;
  }));

  document.querySelector("#dashboard-add").addEventListener("click", () => {
    if (!requireAdmin()) return;
    activateSection("monitoring");
  });
  document.querySelector("#growth-add").addEventListener("click", () => {
    if (!requireAdmin()) return;
    activateSection("monitoring");
  });
  document.querySelector("#add-monitoring").addEventListener("click", () => {
    if (!requireAdmin()) return;
    document.querySelector("#monitoring-form-wrap").innerHTML = buildMonitoringForm();
    bindMonitoringForm();
  });
  document.querySelector("#add-story").addEventListener("click", () => {
    if (!requireAuth()) return;
    document.querySelector("#story-form-wrap").innerHTML = buildStoryForm();
    bindStoryForm();
  });
  document.querySelector("#edit-own-profile").addEventListener("click", () => {
    if (!requireAuth()) return;
    showProfileForm(profile);
    bindProfileForm();
  });
  bindSiteMediaFilePreview("#site-background-form", "#site-background-preview", "#site-background-status", renderSiteBackgroundPreview, validateBackgroundFile);
  bindSiteMediaFilePreview("#dashboard-hero-form", "#dashboard-hero-preview", "#dashboard-hero-status", renderDashboardHeroPreview, validateDashboardHeroPhoto);
  document.querySelector("#site-background-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireAdmin()) return;
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    const file = form.elements.media.files[0];
    if (!file) {
      showToast("Choose an image or video first.");
      return;
    }
    submit.disabled = true;
    document.querySelector("#site-background-status").textContent = "Uploading website background…";
    try {
      const message = await saveSiteBackground(file);
      document.querySelector("#site-background-status").textContent = message;
      form.reset();
      setTimeout(() => { document.querySelector("#site-background-status").textContent = message; }, 0);
      showToast(message);
    } catch (error) {
      console.error("Could not update the website background.", error);
      document.querySelector("#site-background-status").textContent = error.message || "Could not update the background.";
      showToast(error.message || "Could not update the background.");
    } finally {
      submit.disabled = false;
    }
  });
  document.querySelector("#dashboard-hero-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireAdmin()) return;
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    const file = form.elements.media.files[0];
    if (!file) {
      showToast("Choose a dashboard photo first.");
      return;
    }
    submit.disabled = true;
    document.querySelector("#dashboard-hero-status").textContent = "Uploading dashboard photo…";
    try {
      const message = await saveDashboardHeroPhoto(file);
      document.querySelector("#dashboard-hero-status").textContent = message;
      form.reset();
      setTimeout(() => { document.querySelector("#dashboard-hero-status").textContent = message; }, 0);
      showToast(message);
    } catch (error) {
      console.error("Could not update the dashboard photo.", error);
      document.querySelector("#dashboard-hero-status").textContent = error.message || "Could not update the dashboard photo.";
      showToast(error.message || "Could not update the dashboard photo.");
    } finally {
      submit.disabled = false;
    }
  });
  document.querySelector("#clear-site-background").addEventListener("click", async () => {
    if (!requireAdmin()) return;
    if (!siteBackgroundSetting?.media_path) return;
    if (!window.confirm("Remove the custom website background? The site will use a tree photo or the canopy background instead.")) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const message = await clearSiteMediaSetting(
        "background",
        siteBackgroundSetting,
        "Website background",
        (setting) => { siteBackgroundSetting = setting; }
      );
      document.querySelector("#site-background-status").textContent = message;
      showToast(message);
    } catch (error) {
      document.querySelector("#site-background-status").textContent = error.message || "Could not clear the website background.";
      showToast(error.message || "Could not clear the website background.");
    } finally {
      button.disabled = !siteBackgroundSetting?.media_path;
    }
  });
  document.querySelector("#clear-dashboard-hero").addEventListener("click", async (event) => {
    if (!requireAdmin()) return;
    if (!dashboardHeroSetting?.media_path) return;
    if (!window.confirm("Remove the custom dashboard photo? The latest available tree photo will be used instead.")) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const message = await clearSiteMediaSetting(
        "dashboard_hero",
        dashboardHeroSetting,
        "Dashboard photo",
        (setting) => { dashboardHeroSetting = setting; }
      );
      document.querySelector("#dashboard-hero-status").textContent = message;
      showToast(message);
    } catch (error) {
      document.querySelector("#dashboard-hero-status").textContent = error.message || "Could not clear the dashboard photo.";
      showToast(error.message || "Could not clear the dashboard photo.");
    } finally {
      button.disabled = !dashboardHeroSetting?.media_path;
    }
  });
  document.addEventListener("click", async (event) => {
    const expandChart = event.target.closest("[data-expand-chart]");
    if (expandChart) {
      const card = expandChart.closest("[data-chart-card]");
      const expanded = card.classList.toggle("is-expanded");
      expandChart.setAttribute("aria-expanded", String(expanded));
      expandChart.textContent = expanded ? "Close expanded chart" : "Expand chart";
      document.body.classList.toggle("dashboard-chart-expanded", expanded);
      return;
    }
    const closeForm = event.target.closest(".close-form");
    if (closeForm) {
      const form = closeForm.closest(".entry-form");
      if (form.id === "profile-form") {
        form.dispatchEvent(new Event("profile-editor:close"));
        form.querySelectorAll("[data-profile-preview]").forEach((preview) => {
          if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
        });
        form.closest("#profile-form-wrap, #profile-detail-form-wrap")?.replaceChildren();
      } else if (form.id === "tree-form") {
        form.dispatchEvent(new Event("tree-editor:close"));
        form.querySelectorAll("[data-tree-preview]").forEach((preview) => {
          if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
        });
        form.closest("#tree-form-wrap")?.replaceChildren();
      } else {
        form.remove();
      }
      return;
    }
    const flyToTree = event.target.closest("[data-location-fly-to]");
    if (flyToTree) {
      flyToLocationTree(flyToTree.dataset.locationFlyTo);
      return;
    }
    const like = event.target.closest("[data-story-like]");
    if (like) {
      if (!requireAuth()) return;
      const storyId = like.dataset.storyLike;
      const { data: existing } = await crislynSupabase.from("story_interactions").select("id").eq("story_id", storyId).eq("profile_id", session.user.id).maybeSingle();
      if (existing) {
        await crislynSupabase.from("story_interactions").delete().eq("id", existing.id);
      } else {
        await crislynSupabase.from("story_interactions").insert({ story_id: storyId, profile_id: session.user.id, interaction_type: "like" });
      }
      await loadStoryInteractions();
      return;
    }
    const deleteStory = event.target.closest("[data-delete-story]");
    if (deleteStory) {
      const story = stories.find((item) => item.id === deleteStory.dataset.deleteStory);
      if (!story || (!isAdmin() && story.profile_id !== session?.user?.id)) {
        showToast("You do not have permission to delete this story.");
        return;
      }
      if (!window.confirm("Delete this story? This cannot be undone.")) return;
      let query = crislynSupabase.from("stories").delete().eq("id", story.id);
      if (!isAdmin()) query = query.eq("profile_id", session.user.id);
      const { error } = await query;
      if (error) showToast(error.message);
      else {
        showToast("Story deleted.");
        await loadData();
      }
      return;
    }
    const editStory = event.target.closest("[data-edit-story]");
    if (editStory) {
      const story = stories.find((item) => item.id === editStory.dataset.editStory);
      if (!story || (!isAdmin() && story.profile_id !== session?.user?.id)) {
        showToast("You do not have permission to edit this story.");
        return;
      }
      document.querySelector("#story-form-wrap").innerHTML = buildStoryForm(story);
      bindStoryForm();
      return;
    }
    const archiveProfile = event.target.closest("[data-archive-profile]");
    if (archiveProfile) {
      const target = profiles.find((item) => item.id === archiveProfile.dataset.archiveProfile);
      if (!isAdmin() || !target || target.role === "admin" || target.id === session?.user?.id) {
        showToast("Only an administrator can archive a contributor profile.");
        return;
      }
      if (!window.confirm(`Archive ${target.full_name || "this profile"}? It will be hidden from the community list, while linked trees and records stay saved.`)) return;
      const { error } = await crislynSupabase.from("profiles").update({ is_archived: true, updated_at: new Date().toISOString() }).eq("id", target.id);
      if (error) {
        console.error("Could not archive contributor profile.", error);
        showToast(/is_archived|column.*does not exist/i.test(error.message) ? "Profile archive setup is missing. Run supabase-profile-archive.sql in Supabase SQL Editor." : profileWriteErrorMessage(error));
        return;
      }
      await loadData();
      showToast("Profile archived. Its linked records were kept.");
      return;
    }
    const restoreProfile = event.target.closest("[data-restore-profile]");
    if (restoreProfile) {
      const target = profiles.find((item) => item.id === restoreProfile.dataset.restoreProfile);
      if (!isAdmin() || !target || !target.is_archived) {
        showToast("Only an administrator can restore an archived profile.");
        return;
      }
      const { error } = await crislynSupabase.from("profiles").update({ is_archived: false, updated_at: new Date().toISOString() }).eq("id", target.id);
      if (error) {
        console.error("Could not restore contributor profile.", error);
        showToast(/is_archived|column.*does not exist/i.test(error.message) ? "Profile archive setup is missing. Run supabase-profile-archive.sql in Supabase SQL Editor." : profileWriteErrorMessage(error));
        return;
      }
      await loadData();
      showToast("Profile restored.");
      return;
    }
    const editProfile = event.target.closest("[data-edit-profile]");
    if (editProfile) {
      const target = profiles.find((item) => item.id === editProfile.dataset.editProfile);
      if (!target || (!isAdmin() && target.id !== session?.user?.id)) {
        showToast("You can only edit your own profile. Administrators may edit any contributor profile.");
        return;
      }
      showProfileForm(target, Boolean(editProfile.closest("#profile-detail")));
      bindProfileForm();
      return;
    }
    const viewProfile = event.target.closest("[data-profile-id]");
    if (viewProfile) {
      showProfile(profiles.find((item) => item.id === viewProfile.dataset.profileId));
      return;
    }
    const openTree = event.target.closest("[data-open-tree]");
    if (openTree) {
      selectedTree = trees.find((tree) => tree.id === openTree.dataset.openTree) || null;
      renderTrees();
      renderMonitoring();
      renderDashboard();
      renderScience();
      renderLocation();
      renderWhyStories();
      activateSection("tree");
      return;
    }
    const treeMonitoringLink = event.target.closest("[data-tree-monitoring]");
    if (treeMonitoringLink) {
      const targetTree = trees.find((tree) => tree.id === treeMonitoringLink.dataset.treeMonitoring);
      if (!targetTree) {
        showToast("Monitoring history is not available for this tree.");
        return;
      }
      const treeForm = document.querySelector("#tree-form");
      if (treeForm) treeForm.querySelector(".tree-editor-close")?.click();
      selectedTree = targetTree;
      renderMonitoring();
      activateSection("monitoring");
      return;
    }
    const publicTreeLink = event.target.closest("[data-tree-view-public]");
    if (publicTreeLink) {
      const targetTree = trees.find((tree) => tree.id === publicTreeLink.dataset.treeViewPublic);
      if (!targetTree) {
        showToast("This tree profile is no longer available.");
        return;
      }
      const treeForm = document.querySelector("#tree-form");
      if (treeForm) treeForm.querySelector(".tree-editor-close")?.click();
      selectedTree = targetTree;
      renderTrees();
      renderMonitoring();
      renderDashboard();
      renderScience();
      renderLocation();
      renderWhyStories();
      activateSection("tree");
      return;
    }
    const editTree = event.target.closest("[data-tree-edit]");
    if (editTree) {
      if (!profile || profile.role !== "admin") {
        showToast("Only an administrator can edit tree information.");
        return;
      }
      const tree = trees.find((item) => item.id === editTree.dataset.treeEdit);
      const wrapper = document.querySelector("#tree-form-wrap");
      wrapper.innerHTML = buildTreeForm(tree);
      const form = wrapper.querySelector("#tree-form");
      if (form) form.treeEditorReturnFocus = document.activeElement;
      bindTreeForm();
      return;
    }
    const deleteMonitoring = event.target.closest("[data-delete-monitoring]");
    if (deleteMonitoring) {
      const record = monitoring.find((item) => item.id === deleteMonitoring.dataset.deleteMonitoring);
      if (!record || !isAdmin() || !session) {
        showToast("Only an administrator can delete monitoring records.");
        return;
      }
      const addTreeMonitoring = event.target.closest("[data-add-tree-monitoring]");
      if (addTreeMonitoring) {
        if (!requireAdmin()) return;
        const wrap = document.querySelector("#monitoring-form-wrap");
        wrap.innerHTML = buildMonitoringForm(addTreeMonitoring.dataset.addTreeMonitoring);
        bindMonitoringForm();
        wrap.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      if (!window.confirm("Delete this monitoring record? This cannot be undone.")) return;
      let query = crislynSupabase.from("monitoring_logs").delete().eq("id", record.id);
      if (!isAdmin()) query = query.eq("recorded_by", session.user.id);
      const { error } = await query;
      if (error) showToast(error.message);
      else {
        showToast("Monitoring record deleted.");
        await loadData();
      }
      return;
    }
    const editMonitoring = event.target.closest("[data-edit-monitoring]");
    if (editMonitoring) {
      const record = monitoring.find((item) => item.id === editMonitoring.dataset.editMonitoring);
    if (!record || !isAdmin() || !session) {
      showToast("Only an administrator can edit monitoring records.");
        return;
      }
      showMonitoringForm(record);
      return;
    }
    const deleteTreePhoto = event.target.closest("[data-delete-tree-photo]");
    if (deleteTreePhoto) {
      if (!isAdmin()) {
        showToast("Only an administrator can remove tree photographs.");
        return;
      }
      const photo = treePhotos.find((item) => item.id === deleteTreePhoto.dataset.deleteTreePhoto);
      if (!photo || !window.confirm("Remove this tree photograph?")) return;
      const tree = trees.find((item) => item.id === photo.tree_id);
      if (tree?.tree_image === photo.photo_url) {
        const replacement = treePhotos.find((item) => item.tree_id === photo.tree_id && item.id !== photo.id);
        const { error: treeError } = await crislynSupabase.from("trees").update({
          tree_image: replacement?.photo_url || null,
          updated_at: new Date().toISOString()
        }).eq("id", photo.tree_id);
        if (treeError) {
          showToast(treeError.message);
          return;
        }
      }
      const { error } = await crislynSupabase.from("tree_photos").delete().eq("id", photo.id);
      if (error) {
        showToast(error.message);
        return;
      }
      const { error: storageError } = await crislynSupabase.storage.from("tree-images").remove([photo.photo_url]);
      if (storageError) {
        console.error("Could not remove the tree photo from storage.", storageError);
        showToast("Photo removed from the gallery, but its stored file could not be deleted.");
      } else {
        showToast("Tree photograph removed.");
      }
      await loadData();
    }
  });
  document.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-comment-story]");
    if (!form) return;
    event.preventDefault();
    if (!requireAuth()) return;
    const comment = form.elements.comment.value.trim();
    if (!comment) return;
    const { error } = await crislynSupabase.from("story_comments").insert({
      story_id: form.dataset.commentStory,
      profile_id: session.user.id,
      comment
    });
    if (error) showToast(error.message);
    else {
      form.reset();
      showToast("Comment published.");
      await loadStoryInteractions();
    }
  });
  const searchField = document.querySelector(".search-field");
  const searchToggle = document.querySelector("#search-toggle");
  const searchInput = document.querySelector("#site-search");
  searchToggle.addEventListener("click", () => {
    const open = searchField.classList.toggle("search-open");
    searchToggle.setAttribute("aria-expanded", String(open));
    searchToggle.setAttribute("aria-label", open ? "Close search" : "Open search");
    if (open) searchInput.focus();
    else {
      searchInput.value = "";
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  searchInput.addEventListener("input", (event) => {
    const section = document.querySelector(".page-section.active");
    const query = event.target.value.trim().toLowerCase();
    let count = 0;
    section.querySelectorAll(".searchable").forEach((item) => {
      const match = !query || item.textContent.toLowerCase().includes(query);
      item.classList.toggle("search-hidden", !match);
      if (match) count++;
    });
    const feedback = document.querySelector("#search-feedback");
    feedback.textContent = query ? (count ? `${count} matching items.` : "No matching items found.") : "";
  });
  document.querySelector("#add-tree").addEventListener("click", () => {
    if (!requireAuth()) return;
    if (!profile || profile.role !== "admin") {
      showToast("Only an administrator can register a tree.");
      return;
    }
    const wrapper = document.querySelector("#tree-form-wrap");
    wrapper.innerHTML = buildTreeForm();
    const form = wrapper.querySelector("#tree-form");
    if (form) form.treeEditorReturnFocus = document.activeElement;
    bindTreeForm();
  });
  crislynSupabase.auth.onAuthStateChange(async () => {
    await loadAuth();
    await loadData();
  });
}

function bindTreeLocationPicker(form) {
  const mapElement = form.querySelector("[data-tree-location-editor-map]");
  const status = form.querySelector("[data-location-editor-status]");
  const latitudeInput = form.elements.latitude;
  const longitudeInput = form.elements.longitude;
  const googleMapsInput = form.elements.google_maps_url;
  const addressSearch = form.querySelector("[data-location-address-search]");
  if (!mapElement || !status || !latitudeInput || !longitudeInput || !googleMapsInput) return;
  const updateAddressSearch = () => {
    const query = [
      form.elements.planting_location.value.trim(),
      form.elements.address_barangay.value.trim(),
      form.elements.address_city.value.trim(),
      form.elements.address_province.value.trim(),
      form.elements.address_country.value.trim(),
      form.elements.address_other.value.trim()
    ].filter(Boolean).join(", ");
    addressSearch.href = googleMapsSearchUrl(null, query);
    addressSearch.hidden = !query;
  };
  const say = (message, isError = false) => {
    status.textContent = message;
    status.classList.toggle("is-error", isError);
  };
  let marker = null;
  let map = null;
  let updateMarker = null;
  updateAddressSearch();
  [
    form.elements.planting_location,
    form.elements.address_barangay,
    form.elements.address_city,
    form.elements.address_province,
    form.elements.address_country,
    form.elements.address_other
  ].forEach((input) => input.addEventListener("input", updateAddressSearch));
  form.querySelector("[data-location-use-url]")?.addEventListener("click", () => {
    const normalizedUrl = normalizeGoogleMapsUrl(googleMapsInput.value);
    if (normalizedUrl === null) {
      say("Enter a secure Google Maps URL, then try again.", true);
      googleMapsInput.focus();
      return;
    }
    if (!normalizedUrl) {
      say("Paste a Google Maps URL first.", true);
      googleMapsInput.focus();
      return;
    }
    const coordinates = parseGoogleMapsCoordinates(normalizedUrl);
    googleMapsInput.value = normalizedUrl;
    if (!coordinates) {
      say("This Google Maps URL does not include coordinates. Open it in Google Maps, copy the exact coordinates, or click the planting point on the map.", true);
      return;
    }
    latitudeInput.value = String(coordinates.latitude);
    longitudeInput.value = String(coordinates.longitude);
    if (updateMarker) updateMarker({ lat: coordinates.latitude, lng: coordinates.longitude });
    else say(`Coordinates extracted: ${coordinates.latitude}, ${coordinates.longitude}. Map preview unavailable; save to keep this location.`);
  });
  form.querySelector("[data-location-clear]")?.addEventListener("click", () => {
    latitudeInput.value = "";
    longitudeInput.value = "";
    googleMapsInput.value = "";
    marker?.remove();
    marker = null;
    say("Coordinates and the saved map link will be removed when you save this tree.");
  });
  if (!window.L) {
    say("The map picker could not load. Enter valid coordinates manually or use the Google Maps link.", true);
    return;
  }
  const savedPosition = parseTreeCoordinateFields(latitudeInput.value, longitudeInput.value);
  const hasSavedPosition = savedPosition && savedPosition.latitude != null;
  map = window.L.map(mapElement, { scrollWheelZoom: false }).setView(
    hasSavedPosition ? [savedPosition.latitude, savedPosition.longitude] : [0, 0],
    hasSavedPosition ? 17 : 2
  );
  const tileLayer = window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
  });
  tileLayer.on("tileerror", () => say("OpenStreetMap tiles are unavailable. You can still enter coordinates manually or use the Google Maps URL."));
  tileLayer.addTo(map);
  updateMarker = (position, center = true) => {
    const latlng = [position.lat, position.lng];
    if (!marker) {
      marker = window.L.marker(latlng, { draggable: true, title: "Tree planting location" }).addTo(map);
      marker.on("dragend", () => {
        const moved = marker.getLatLng();
        latitudeInput.value = moved.lat.toFixed(6);
        longitudeInput.value = moved.lng.toFixed(6);
        say(`Selected ${formatTreeCoordinates({ lat: moved.lat, lng: moved.lng })}. Save the tree record to keep this location.`);
      });
    } else marker.setLatLng(latlng);
    if (center) map.setView(latlng, Math.max(map.getZoom(), 16));
    say(`Selected ${formatTreeCoordinates(position)}. Save the tree record to keep this location.`);
  };
  const syncFieldsToMap = () => {
    const hasLatitude = Boolean(latitudeInput.value.trim());
    const hasLongitude = Boolean(longitudeInput.value.trim());
    if (!hasLatitude && !hasLongitude) {
      marker?.remove();
      marker = null;
      say("No coordinates selected. Click the exact planting point or enter both coordinates.");
      return;
    }
    const position = parseTreeCoordinateFields(latitudeInput.value, longitudeInput.value);
    if (!position || position.latitude == null) {
      say(hasLatitude && hasLongitude
        ? "Enter valid decimal-degree coordinates: latitude −90 to 90 and longitude −180 to 180."
        : "Enter both latitude and longitude, or clear both fields.", true);
      return;
    }
    updateMarker({ lat: position.latitude, lng: position.longitude });
  };
  map.on("click", (event) => {
    latitudeInput.value = event.latlng.lat.toFixed(6);
    longitudeInput.value = event.latlng.lng.toFixed(6);
    updateMarker(event.latlng, false);
  });
  [latitudeInput, longitudeInput].forEach((input) => {
    input.addEventListener("input", syncFieldsToMap);
    input.addEventListener("change", syncFieldsToMap);
  });
  if (hasSavedPosition) updateMarker({ lat: savedPosition.latitude, lng: savedPosition.longitude }, false);
  else say("No coordinates selected. Click the exact planting point or enter both coordinates.");
  form.addEventListener("tree-editor:close", () => map.remove(), { once: true });
  window.requestAnimationFrame(() => map.invalidateSize());
}

function bindTreeForm() {
  const form = document.querySelector("#tree-form");
  if (!form) return;
  const overlay = form.closest("[data-tree-editor-backdrop]");
  const returnFocus = form.treeEditorReturnFocus;
  const focusableSelector = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]):not(.profile-file-input), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  document.body.classList.add("profile-editor-open");
  const closeEditor = () => form.querySelector(".tree-editor-close")?.click();
  const handleEditorKeys = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeEditor();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(form.querySelectorAll(focusableSelector)).filter((item) => item.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !form.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener("keydown", handleEditorKeys);
  form.addEventListener("tree-editor:close", () => {
    document.removeEventListener("keydown", handleEditorKeys);
    document.body.classList.remove("profile-editor-open");
    if (returnFocus?.isConnected) returnFocus.focus();
  }, { once: true });
  overlay?.addEventListener("click", (event) => {
    if (event.target === overlay) closeEditor();
  });
  form.querySelector(".tree-editor-close")?.focus();

  const liveText = (key, value, fallback = "Not recorded") => {
    const node = form.querySelector(`[data-tree-live="${key}"]`);
    if (node) node.textContent = value || fallback;
  };
  const previewFor = (kind) => form.querySelector(`[data-tree-preview="${kind}"]`);
  const resetPreview = (kind, removeExisting = false) => {
    const preview = previewFor(kind);
    if (!preview) return;
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
    const existingUrl = removeExisting ? "" : preview.dataset.existingUrl;
    if (kind === "photo") {
      preview.innerHTML = existingUrl
        ? `<img src="${escapeText(existingUrl)}" alt="Tree photograph preview" style="object-position:${profileImagePosition(form.elements.tree_image_position.value)}">`
        : '<svg><use href="#i-leaf"/></svg>';
    } else {
      const fallbackUrl = preview.dataset.fallbackUrl;
      const imageUrl = existingUrl || fallbackUrl;
      preview.innerHTML = imageUrl
        ? `<img src="${escapeText(imageUrl)}" alt="Tree cover preview" style="object-position:${profileImagePosition(form.elements.cover_image_position.value)}">`
        : '<div class="profile-cover-placeholder" aria-hidden="true"></div>';
    }
  };
  const updateImagePosition = (kind) => {
    const preview = previewFor(kind);
    const image = preview?.querySelector("img");
    const field = kind === "photo" ? form.elements.tree_image_position : form.elements.cover_image_position;
    if (image && field) image.style.objectPosition = profileImagePosition(field.value);
  };
  const updateLivePreview = () => {
    const commonName = form.elements.common_name.value.trim();
    const scientificName = form.elements.scientific_name.value.trim();
    const description = form.elements.description.value.trim();
    const category = form.elements.tree_category.value.trim();
    const botanical = form.elements.botanical_characteristics.value.trim();
    const environmental = form.elements.environmental_benefits.value.trim();
    const story = form.elements.story.value.trim();
    const storyRemoved = Boolean(form.elements.remove_story?.checked);
    const selectedContributor = form.elements.planted_by.selectedOptions[0]?.textContent.trim();
    const plantingDate = form.elements.date_planted.value;
    liveText("common-name", commonName, "Unnamed tree");
    liveText("scientific-name", scientificName, "Scientific name not recorded");
    liveText("tree-number", form.elements.tree_number.value.trim(), "Not assigned");
    liveText("contributor", selectedContributor, "Not recorded");
    liveText("description", description, "No description has been added.");
    liveText("planting-date", plantingDate ? formatDate(plantingDate) : "", "Not recorded");
    liveText("planting-location", [
      form.elements.planting_location.value.trim(),
      serializePlantingAddress(form),
      form.elements.location_description.value.trim()
    ].filter(Boolean).join(" · "));
    liveText("category", category);
    liveText("classification", form.elements.tree_classification.value.trim());
    liveText("family", form.elements.family.value.trim());
    liveText("origin", form.elements.origin_status.value.trim());
    liveText("botanical", botanical);
    liveText("leaf", form.elements.leaf_characteristics.value.trim());
    liveText("growth", form.elements.growth_requirements.value.trim());
    liveText("planting-description", form.elements.planting_description.value.trim());
    liveText("environmental", environmental);
    liveText("ecological", form.elements.ecological_importance.value.trim());
    liveText("community", form.elements.community_benefits.value.trim());
    liveText("biodiversity", form.elements.biodiversity.value.trim());
    liveText("sustainability", form.elements.sustainability.value.trim());
    liveText("sdg", form.elements.sdg_alignment.value.trim());
    liveText("story", storyRemoved ? "" : story, storyRemoved ? "This personal story will be removed when saved." : "The contributor’s story will preview here.");
    const storyPreview = previewFor("story");
    if (storyPreview) storyPreview.textContent = storyRemoved ? "This personal story will be removed when saved." : story || "The contributor’s story will preview here.";
    const storyCount = form.querySelector('[data-tree-character-count="story"]');
    if (storyCount) storyCount.textContent = String(form.elements.story.value.length);
  };
  ["tree_number", "common_name", "scientific_name", "family", "tree_category", "tree_classification", "origin_status", "description", "botanical_characteristics", "leaf_characteristics", "growth_requirements", "environmental_benefits", "ecological_importance", "community_benefits", "biodiversity", "sustainability", "sdg_alignment", "planting_location", "address_barangay", "address_city", "address_province", "address_country", "address_other", "location_description", "planting_description", "date_planted", "story"].forEach((name) => {
    form.elements[name].addEventListener("input", updateLivePreview);
    form.elements[name].addEventListener("change", updateLivePreview);
  });
  form.elements.planted_by.addEventListener("change", updateLivePreview);
  form.elements.remove_story?.addEventListener("change", updateLivePreview);
  form.elements.tree_image_position.addEventListener("change", () => updateImagePosition("photo"));
  form.elements.cover_image_position.addEventListener("change", () => updateImagePosition("cover"));

  const inputOptions = {
    tree_photo: { kind: "photo", input: form.elements.tree_photo, remove: form.elements.remove_tree_photo },
    cover_photo_file: { kind: "cover", input: form.elements.cover_photo_file, remove: form.elements.remove_cover_image },
    photos: { kind: "gallery", input: form.elements.photos }
  };
  const openFilePicker = (name) => {
    const input = form.elements[name];
    if (input) {
      input.value = "";
      input.click();
    }
  };
  const handleFiles = (name, files) => {
    const options = inputOptions[name];
    if (!options) return;
    const errorNode = form.querySelector(`[data-tree-file-error="${options.kind}"]`);
    const fileName = form.querySelector(`[data-tree-file-name="${options.kind}"]`);
    if (errorNode) {
      errorNode.textContent = "";
      errorNode.hidden = true;
    }
    if (!files.length) return;
    try {
      files.forEach((file) => validateUploadFile("tree-images", file));
    } catch (error) {
      if (errorNode) {
        errorNode.textContent = error.message;
        errorNode.hidden = false;
      }
      options.input.value = "";
      if (fileName) fileName.textContent = options.kind === "gallery" ? "No new photographs selected" : "No new photo selected";
      if (options.kind !== "gallery") {
        resetPreview(options.kind, Boolean(options.remove?.checked));
        if (options.kind === "photo") {
          const coverPreview = previewFor("cover");
          if (coverPreview) coverPreview.dataset.fallbackUrl = options.remove.checked ? "" : previewFor("photo")?.dataset.existingUrl || "";
          resetPreview("cover");
        }
      }
      return;
    }
    if (options.kind === "gallery") {
      if (fileName) fileName.textContent = files.map((file) => file.name).join(", ");
      return;
    }
    options.remove.checked = false;
    const preview = previewFor(options.kind);
    if (!preview) return;
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    const objectUrl = URL.createObjectURL(files[0]);
    preview.dataset.objectUrl = objectUrl;
    const position = options.kind === "photo" ? form.elements.tree_image_position.value : form.elements.cover_image_position.value;
    preview.innerHTML = `<img src="${escapeText(objectUrl)}" alt="Selected ${options.kind === "photo" ? "tree" : "cover"} photograph preview" style="object-position:${profileImagePosition(position)}">`;
    if (fileName) fileName.textContent = files[0].name;
    if (options.kind === "photo" && !form.elements.cover_photo_file.files[0]) {
      const coverPreview = previewFor("cover");
      if (coverPreview) {
        coverPreview.dataset.fallbackUrl = objectUrl;
        resetPreview("cover");
      }
    }
  };
  Object.keys(inputOptions).forEach((name) => {
    const input = inputOptions[name].input;
    input.addEventListener("change", () => handleFiles(name, Array.from(input.files || [])));
  });
  form.querySelectorAll("[data-tree-browse-file]").forEach((button) => {
    button.addEventListener("click", () => openFilePicker(button.dataset.treeBrowseFile));
  });
  form.querySelectorAll("[data-tree-dropzone]").forEach((zone) => {
    const kind = zone.dataset.treeDropzone;
    const inputName = kind === "photo" ? "tree_photo" : kind === "cover" ? "cover_photo_file" : "photos";
    zone.addEventListener("click", (event) => {
      if (!event.target.closest("button")) openFilePicker(inputName);
    });
    zone.addEventListener("keydown", (event) => {
      if (event.target !== zone || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      openFilePicker(inputName);
    });
    ["dragenter", "dragover"].forEach((name) => zone.addEventListener(name, (event) => {
      event.preventDefault();
      zone.classList.add("is-dragover");
    }));
    ["dragleave", "drop"].forEach((name) => zone.addEventListener(name, (event) => {
      event.preventDefault();
      zone.classList.remove("is-dragover");
    }));
    zone.addEventListener("drop", (event) => {
      const files = Array.from(event.dataTransfer?.files || []);
      if (!files.length) return;
      const input = inputOptions[inputName].input;
      try {
        const transfer = new DataTransfer();
        files.forEach((file) => transfer.items.add(file));
        input.files = transfer.files;
        handleFiles(inputName, files);
      } catch (error) {
        const errorNode = form.querySelector(`[data-tree-file-error="${kind}"]`);
        if (errorNode) {
          errorNode.textContent = "This browser could not attach the dropped files. Use Browse Photos instead.";
          errorNode.hidden = false;
        }
      }
    });
  });
  form.elements.remove_tree_photo.addEventListener("change", () => {
    if (form.elements.remove_tree_photo.checked) {
      form.elements.tree_photo.value = "";
      resetPreview("photo", true);
      const coverPreview = previewFor("cover");
      if (coverPreview) coverPreview.dataset.fallbackUrl = "";
      resetPreview("cover");
    } else {
      resetPreview("photo");
      const coverPreview = previewFor("cover");
      if (coverPreview) coverPreview.dataset.fallbackUrl = previewFor("photo")?.dataset.existingUrl || "";
      resetPreview("cover");
    }
  });
  form.elements.remove_cover_image.addEventListener("change", () => {
    if (form.elements.remove_cover_image.checked) {
      form.elements.cover_photo_file.value = "";
      resetPreview("cover", true);
    } else resetPreview("cover");
  });
  const clearCoordinateError = () => {
    const errorNode = form.querySelector("[data-tree-coordinates-error]");
    if (errorNode) {
      errorNode.textContent = "";
      errorNode.hidden = true;
    }
    form.elements.latitude.removeAttribute("aria-invalid");
    form.elements.longitude.removeAttribute("aria-invalid");
  };
  [form.elements.latitude, form.elements.longitude].forEach((input) => input.addEventListener("input", clearCoordinateError));
  bindTreeLocationPicker(form);
  updateLivePreview();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!profile || profile.role !== "admin") {
      showToast("Only an administrator can edit tree information.");
      return;
    }
    const coordinates = parseTreeCoordinateFields(form.elements.latitude.value, form.elements.longitude.value);
    const coordinatesError = form.querySelector("[data-tree-coordinates-error]");
    if (!coordinates) {
      if (coordinatesError) {
        coordinatesError.textContent = "Enter both valid decimal-degree coordinates, or leave both blank. Latitude must be −90 to 90 and longitude −180 to 180.";
        coordinatesError.hidden = false;
      }
      form.elements.latitude.setAttribute("aria-invalid", "true");
      form.elements.longitude.setAttribute("aria-invalid", "true");
      (form.elements.latitude.value.trim() ? form.elements.longitude : form.elements.latitude).focus();
      return;
    }
    const googleMapsUrl = normalizeGoogleMapsUrl(form.elements.google_maps_url.value);
    const mapsUrlError = form.querySelector("[data-location-editor-status]");
    if (googleMapsUrl === null) {
      if (mapsUrlError) {
        mapsUrlError.textContent = "Enter a secure Google Maps URL, or clear the map-link field.";
        mapsUrlError.classList.add("is-error");
      }
      form.elements.google_maps_url.setAttribute("aria-invalid", "true");
      form.elements.google_maps_url.focus();
      return;
    }
    if (coordinatesError) {
      coordinatesError.textContent = "";
      coordinatesError.hidden = true;
    }
    form.elements.latitude.removeAttribute("aria-invalid");
    form.elements.longitude.removeAttribute("aria-invalid");
    form.elements.google_maps_url.removeAttribute("aria-invalid");
    if (mapsUrlError) mapsUrlError.classList.remove("is-error");
    const submit = form.querySelector('[type="submit"]');
    const feedback = form.querySelector(".profile-upload-feedback");
    const progress = form.querySelector(".profile-upload-progress");
    submit.disabled = true;
    form.setAttribute("aria-busy", "true");
    if (feedback) feedback.textContent = "Saving tree information…";
    if (progress) progress.hidden = false;
    const uploadedTreeFiles = [];
    const uploadedGalleryFiles = [];
    let galleryRecordsSaved = false;
    let treeRecordSaved = false;
    try {
      const treeId = form.dataset.treeId;
      const tree = trees.find((item) => item.id === treeId);
      const treePhotoFile = form.elements.tree_photo.files[0];
      const coverPhotoFile = form.elements.cover_photo_file.files[0];
      const galleryFiles = Array.from(form.elements.photos.files || []);
      [treePhotoFile, coverPhotoFile, ...galleryFiles].filter(Boolean).forEach((file) => validateUploadFile("tree-images", file));
      const treeImage = treePhotoFile ? await uploadFile("tree-images", treePhotoFile, session.user.id) : null;
      if (treeImage) uploadedTreeFiles.push(treeImage);
      const coverImage = coverPhotoFile ? await uploadFile("tree-images", coverPhotoFile, session.user.id) : null;
      if (coverImage) uploadedTreeFiles.push(coverImage);
      const plantingAddress = serializePlantingAddress(form);
      const locationUpdates = {
        planting_location: form.elements.planting_location.value.trim() || null,
        planting_address: plantingAddress,
        location_description: form.elements.location_description.value.trim() || null,
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        google_maps_url: googleMapsUrl || null
      };
      const locationChanged = !tree || Object.entries(locationUpdates).some(([field, value]) => String(tree[field] ?? "") !== String(value ?? ""));
      const hasLocationData = Object.values(locationUpdates).some((value) => value != null && value !== "");
      const shouldUpdateLocationTimestamp = locationChanged && (Boolean(tree) || hasLocationData);
      const updates = {
        tree_number: form.elements.tree_number.value.trim(),
        common_name: form.elements.common_name.value.trim() || null,
        scientific_name: form.elements.scientific_name.value.trim() || null,
        family: form.elements.family.value.trim() || null,
        tree_category: form.elements.tree_category.value.trim() || null,
        tree_classification: form.elements.tree_classification.value.trim() || null,
        botanical_characteristics: form.elements.botanical_characteristics.value.trim() || null,
        leaf_characteristics: form.elements.leaf_characteristics.value.trim() || null,
        growth_requirements: form.elements.growth_requirements.value.trim() || null,
        origin_status: form.elements.origin_status.value.trim() || null,
        ...locationUpdates,
        ...(shouldUpdateLocationTimestamp ? { location_updated_at: new Date().toISOString() } : {}),
        date_planted: form.elements.date_planted.value || null,
        planting_description: form.elements.planting_description.value.trim() || null,
        description: form.elements.description.value.trim() || null,
        environmental_benefits: form.elements.environmental_benefits.value.trim() || null,
        ecological_importance: form.elements.ecological_importance.value.trim() || null,
        community_benefits: form.elements.community_benefits.value.trim() || null,
        biodiversity: form.elements.biodiversity.value.trim() || null,
        sustainability: form.elements.sustainability.value.trim() || null,
        sdg_alignment: form.elements.sdg_alignment.value.trim() || null,
        science_references: form.elements.science_references.value.trim() || null,
        planted_by: form.elements.planted_by.value || null,
        tree_image: form.elements.remove_tree_photo.checked ? null : treeImage || tree?.tree_image || null,
        cover_image: form.elements.remove_cover_image.checked ? null : coverImage || tree?.cover_image || null,
        tree_image_position: profileImagePosition(form.elements.tree_image_position.value),
        cover_image_position: profileImagePosition(form.elements.cover_image_position.value),
        updated_at: new Date().toISOString()
      };
      const result = treeId
        ? await crislynSupabase.from("trees").update(updates).eq("id", treeId).select("id").single()
        : await crislynSupabase.from("trees").insert(updates).select("id").single();
      if (result.error) throw result.error;
      treeRecordSaved = true;

      const storyContent = form.elements.story.value.trim();
      if (form.elements.remove_story?.checked && treeStories.some((story) => story.tree_id === result.data.id)) {
        const { error: storyError } = await crislynSupabase.from("tree_stories").delete().eq("tree_id", result.data.id);
        if (storyError) throw new Error(`Tree information was saved, but the personal story could not be removed: ${storyError.message}`);
      } else if (storyContent) {
        if (!form.elements.planted_by.value) throw new Error("Choose the contributor associated with this personal story before saving.");
        const { error: storyError } = await crislynSupabase.from("tree_stories").upsert({
          tree_id: result.data.id,
          profile_id: form.elements.planted_by.value,
          content: storyContent,
          updated_at: new Date().toISOString()
        }, { onConflict: "tree_id" });
        if (storyError) throw new Error(`Tree information was saved, but the personal story could not be updated: ${storyError.message}`);
      }
      for (const file of galleryFiles) uploadedGalleryFiles.push(await uploadFile("tree-images", file, session.user.id));
      if (uploadedGalleryFiles.length) {
        const caption = form.elements.common_name.value.trim() || "Tree photograph";
        const { error: photoError } = await crislynSupabase.from("tree_photos").insert(uploadedGalleryFiles.map((photoUrl) => ({
          tree_id: result.data.id,
          profile_id: profile.id,
          photo_url: photoUrl,
          caption
        })));
        if (photoError) throw new Error(`Tree information was saved, but gallery photos were not added: ${photoError.message}`);
        galleryRecordsSaved = true;
      }
      const previousImagesToRemove = [];
      if (form.elements.remove_tree_photo.checked && tree?.tree_image) previousImagesToRemove.push(tree.tree_image);
      if (form.elements.remove_cover_image.checked && tree?.cover_image) previousImagesToRemove.push(tree.cover_image);
      if (treeImage && tree?.tree_image) previousImagesToRemove.push(tree.tree_image);
      if (coverImage && tree?.cover_image) previousImagesToRemove.push(tree.cover_image);
      if (previousImagesToRemove.length) {
        const storagePaths = previousImagesToRemove
          .filter((path) => path !== updates.tree_image && path !== updates.cover_image)
          .filter((path) => !treePhotos.some((photo) => photo.tree_id === result.data.id && photo.photo_url === path))
          .map((path) => storageObjectPath("tree-images", path))
          .filter(Boolean);
        if (storagePaths.length) {
          const { error: cleanupError } = await crislynSupabase.storage.from("tree-images").remove([...new Set(storagePaths)]);
          if (cleanupError) console.error("Tree details were saved, but replaced images could not be removed.", cleanupError);
        }
      }
      showToast(treeId ? "Tree information updated." : "Tree registered.");
      selectedTree = { id: result.data.id };
      await loadData();
      document.querySelector("#tree-form-wrap").replaceChildren();
    } catch (error) {
      if (!treeRecordSaved && uploadedTreeFiles.length) {
        const { error: cleanupError } = await crislynSupabase.storage.from("tree-images").remove(uploadedTreeFiles);
        if (cleanupError) console.error("Could not clean up tree uploads after the database save failed.", cleanupError);
      }
      if (treeRecordSaved && !galleryRecordsSaved && uploadedGalleryFiles.length) {
        const { error: cleanupError } = await crislynSupabase.storage.from("tree-images").remove(uploadedGalleryFiles);
        if (cleanupError) console.error("Could not clean up gallery uploads after the gallery record failed.", cleanupError);
      }
      const errorMessage = error?.message || "";
      const missingCoordinateFields = /latitude|longitude|planting_address|location_description|google_maps_url|location_updated_at|trees_coordinates_valid/i.test(errorMessage);
      const missingColumns = /column .* does not exist|schema cache/i.test(errorMessage);
      showToast(missingCoordinateFields
        ? "Tree location database fields are missing. Run add-tree-location-fields.sql in the Supabase SQL Editor, then try again."
        : missingColumns
          ? "Tree profile database fields are missing. Run supabase-tree-profiles.sql in the Supabase SQL Editor, then try again."
          : errorMessage || "Could not save the tree profile.");
    } finally {
      submit.disabled = false;
      form.removeAttribute("aria-busy");
      if (progress) progress.hidden = true;
      if (feedback) feedback.textContent = "";
    }
  });
}

function bindMonitoringForm() {
  const form = document.querySelector("#monitoring-form");
  if (!form) return;
  form.elements.observation_date.value = new Date().toISOString().slice(0, 10);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireAdmin()) return;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      let photoUrl = null;
      const file = form.elements.photo.files[0];
      if (file) photoUrl = await uploadFile("monitoring-photos", file, session.user.id);
      const leafCountText = form.elements.leaf_count.value;
      const leafCount = leafCountText ? Number(leafCountText) : null;
      if (leafCount != null && (!Number.isInteger(leafCount) || leafCount < 0)) throw new Error("Leaf count must be a whole number greater than or equal to zero.");
      const weatherEvent = form.elements.weather_event.value;
      const weatherIsSimulated = form.elements.weather_is_simulated.checked;
      if (weatherIsSimulated && weatherEvent === "not_recorded") throw new Error("Select a weather event before marking it simulated.");
      const record = {
        tree_id: form.elements.tree_id.value,
        recorded_by: profile?.id || session.user.id,
        observation_date: form.elements.observation_date.value,
        leaf_count: leafCount,
        tree_height: form.elements.tree_height.value ? Number(form.elements.tree_height.value) : null,
        trunk_diameter: form.elements.trunk_diameter.value ? Number(form.elements.trunk_diameter.value) : null,
        leaf_condition: form.elements.leaf_condition.value.trim() || null,
        overall_condition: form.elements.overall_condition.value.trim() || null,
        weather_event: weatherEvent,
        weather_is_simulated: weatherIsSimulated,
        observations: form.elements.observations.value.trim() || null,
        photo_url: photoUrl,
        is_estimated: form.elements.is_estimated.checked
      };
      const { error } = await crislynSupabase.from("monitoring_logs").insert(record);
      if (error) throw error;
      showToast("Monitoring record published.");
      await loadData();
      document.querySelector("#monitoring-form-wrap").replaceChildren();
    } catch (error) {
      showToast(monitoringSaveErrorMessage(error, "Could not publish the monitoring record."));
    } finally {
      submit.disabled = false;
    }
  });
}

function showMonitoringForm(record) {
  const wrap = document.querySelector("#monitoring-form-wrap");
  wrap.innerHTML = `<form class="panel entry-form" id="monitoring-edit-form" data-record-id="${escapeText(record.id)}">
    <div class="form-heading"><div><p class="eyebrow">Edit observation</p><h2>${escapeText(record.tree?.tree_number || "Tree")} monitoring record</h2></div><button class="close-form" type="button" aria-label="Close monitoring editor">×</button></div>
    <div class="form-fields">
      <label>Tree<select name="tree_id" required>${trees.map((tree) => `<option value="${tree.id}" ${tree.id === record.tree_id ? "selected" : ""}>${escapeText(tree.tree_number)} — ${escapeText(tree.common_name || "Unnamed")}</option>`).join("")}</select></label>
      <label>Observation date<input name="observation_date" type="date" value="${escapeText(record.observation_date || "")}" required></label>
      <label>Leaf count<input name="leaf_count" type="number" min="0" step="1" value="${escapeText(record.leaf_count ?? "")}"></label>
      <label>Tree height (metres)<input name="tree_height" type="number" min="0" step="0.01" value="${escapeText(record.tree_height ?? "")}"></label>
      <label>Trunk diameter (cm)<input name="trunk_diameter" type="number" min="0" step="0.01" value="${escapeText(record.trunk_diameter ?? "")}"></label>
      <label>Leaf condition<input name="leaf_condition" maxlength="100" value="${escapeText(record.leaf_condition || "")}"></label>
      <label>Health status<select name="overall_condition" required>${healthStatusOptions(record.overall_condition || "")}</select></label>
      <label>Weather event<select name="weather_event">${weatherEventOptions(record.weather_event || "not_recorded")}</select></label>
      <label class="wide-field">Observations<textarea name="observations" rows="4" maxlength="2000">${escapeText(record.observations || "")}</textarea></label>
      <label class="wide-field">Observation photograph<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"><small class="upload-hint">Choose a new JPG, PNG, or WebP image up to 5 MB to replace the current photo.</small></label>
      <label class="wide-field inline-check"><input name="weather_is_simulated" type="checkbox" ${record.weather_is_simulated ? "checked" : ""}> This weather entry is simulated and not historical</label>
      <label class="wide-field inline-check"><input name="is_estimated" type="checkbox" ${record.is_estimated ? "checked" : ""}> This record contains estimated/sample data not yet verified in the field</label>
    </div><button class="button button-primary" type="submit">Save monitoring update</button>
  </form>`;
  const form = document.querySelector("#monitoring-edit-form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireAdmin()) {
      return;
    }
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const photo = form.elements.photo.files[0];
      const photoUrl = photo ? await uploadFile("monitoring-photos", photo, session.user.id) : record.photo_url;
      const leafCountText = form.elements.leaf_count.value;
      const leafCount = leafCountText ? Number(leafCountText) : null;
      if (leafCount != null && (!Number.isInteger(leafCount) || leafCount < 0)) throw new Error("Leaf count must be a whole number greater than or equal to zero.");
      const weatherEvent = form.elements.weather_event.value;
      const weatherIsSimulated = form.elements.weather_is_simulated.checked;
      if (weatherIsSimulated && weatherEvent === "not_recorded") throw new Error("Select a weather event before marking it simulated.");
      const { error } = await crislynSupabase.from("monitoring_logs").update({
        tree_id: form.elements.tree_id.value,
        observation_date: form.elements.observation_date.value,
        leaf_count: leafCount,
        tree_height: form.elements.tree_height.value ? Number(form.elements.tree_height.value) : null,
        trunk_diameter: form.elements.trunk_diameter.value ? Number(form.elements.trunk_diameter.value) : null,
        leaf_condition: form.elements.leaf_condition.value.trim() || null,
        overall_condition: form.elements.overall_condition.value.trim() || null,
        weather_event: weatherEvent,
        weather_is_simulated: weatherIsSimulated,
        observations: form.elements.observations.value.trim() || null,
        photo_url: photoUrl || null,
        is_estimated: form.elements.is_estimated.checked
      }).eq("id", record.id);
      if (error) throw error;
      showToast("Monitoring record updated.");
      await loadData();
      wrap.replaceChildren();
    } catch (error) {
      showToast(monitoringSaveErrorMessage(error, "Could not update the monitoring record."));
    } finally {
      submit.disabled = false;
    }
  });
}

function bindStoryForm() {
  const form = document.querySelector("#story-form");
  if (!form) return;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireAuth()) return;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const storyId = form.dataset.storyId;
      const story = storyId ? stories.find((item) => item.id === storyId) : null;
      if (storyId && (!story || (!isAdmin() && story.profile_id !== session.user.id))) {
        throw new Error("You do not have permission to edit this story.");
      }
      let imageUrl = story?.image_url || null;
      const file = form.elements.photo.files[0];
      if (file) imageUrl = await uploadFile("story-images", file, session.user.id);
      const storyData = {
        title: form.elements.title.value.trim(),
        content: form.elements.content.value.trim(),
        image_url: imageUrl
      };
      const result = storyId
        ? await crislynSupabase.from("stories").update({ ...storyData, updated_at: new Date().toISOString() }).eq("id", storyId).select("id").single()
        : await crislynSupabase.from("stories").insert({ ...storyData, profile_id: profile?.id || session.user.id }).select("id").single();
      const { error } = result;
      if (error) throw error;
      showToast(storyId ? "Story updated." : "Story published.");
      await loadData();
      document.querySelector("#story-form-wrap").replaceChildren();
    } catch (error) {
      showToast(error.message || "Could not publish the story.");
    } finally {
      submit.disabled = false;
    }
  });
}

function bindProfileForm() {
  const form = document.querySelector("#profile-form");
  if (!form) return;
  const overlay = form.closest("[data-profile-backdrop]");
  const returnFocus = form.profileEditorReturnFocus;
  const focusableSelector = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]):not(.profile-file-input), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  document.body.classList.add("profile-editor-open");
  const closeEditor = () => form.querySelector(".profile-editor-close")?.click();
  const handleEditorKeys = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeEditor();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(form.querySelectorAll(focusableSelector)).filter((item) => item.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !form.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener("keydown", handleEditorKeys);
  form.addEventListener("profile-editor:close", () => {
    document.removeEventListener("keydown", handleEditorKeys);
    document.body.classList.remove("profile-editor-open");
    if (returnFocus?.isConnected) returnFocus.focus();
  }, { once: true });
  overlay?.addEventListener("click", (event) => {
    if (event.target === overlay) closeEditor();
  });
  form.querySelector(".profile-editor-close")?.focus();

  const previewFor = (kind) => form.querySelector(`[data-profile-preview="${kind}"]`);
  const resetPreview = (kind, removeExisting = false) => {
    const preview = previewFor(kind);
    if (!preview) return;
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
    const existingUrl = removeExisting ? "" : preview.dataset.existingUrl;
    if (kind === "picture") {
      preview.innerHTML = existingUrl
        ? `<img src="${escapeText(existingUrl)}" alt="Current profile picture" style="object-position:${profileImagePosition(form.elements.profile_picture_position.value)}">`
        : `<span class="avatar-placeholder">${escapeText(preview.dataset.initials || "CW")}</span>`;
    } else {
      preview.innerHTML = existingUrl
        ? `<img src="${escapeText(existingUrl)}" alt="Current cover photo" style="object-position:${profileImagePosition(form.elements.cover_position.value)}">`
        : '<div class="profile-cover-placeholder" aria-hidden="true"></div>';
    }
  };
  const updateLivePreview = () => {
    const fullName = form.elements.full_name.value.trim();
    const role = form.elements.community_role.value.trim() || form.elements.community_role.placeholder;
    const location = form.elements.location.value.trim();
    const biography = form.elements.bio.value.trim();
    const interests = form.elements.tree_interests.value.trim();
    const reason = form.elements.participation_reason.value.trim();
    const setText = (selector, value) => {
      const node = form.querySelector(`[data-live-profile="${selector}"]`);
      if (node) node.textContent = value;
    };
    setText("name", fullName || "Community member");
    setText("role", role || "Community member");
    setText("location", location || "Location not shared");
    setText("bio", biography || "No biography provided.");
    setText("interests", interests || "Not specified");
    setText("reason", reason);
    const reasonWrap = form.querySelector("[data-live-reason-wrap]");
    if (reasonWrap) reasonWrap.hidden = !reason;
    const avatar = previewFor("picture");
    if (avatar) {
      avatar.dataset.initials = initials(fullName || "Community member");
      const placeholder = avatar.querySelector(".avatar-placeholder");
      if (placeholder) placeholder.textContent = avatar.dataset.initials;
    }
    const bioCount = form.querySelector('[data-character-count="bio"]');
    if (bioCount) bioCount.textContent = String(form.elements.bio.value.length);
  };
  ["full_name", "community_role", "location", "bio", "tree_interests", "participation_reason"].forEach((fieldName) => {
    form.elements[fieldName].addEventListener("input", updateLivePreview);
  });
  const nameInput = form.elements.full_name;
  const nameError = form.querySelector("#profile-name-error");
  const validateName = () => {
    const invalid = !nameInput.value.trim();
    nameInput.setCustomValidity(invalid ? "Please enter a name." : "");
    if (nameError) nameError.hidden = !invalid || document.activeElement === nameInput;
  };
  nameInput.addEventListener("input", validateName);
  nameInput.addEventListener("blur", validateName);

  const previewFile = (kind, file) => {
    const preview = previewFor(kind);
    if (!preview) return;
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
    if (!file) {
      resetPreview(kind);
      return;
    }
    const url = URL.createObjectURL(file);
    preview.dataset.objectUrl = url;
    const position = kind === "picture" ? form.elements.profile_picture_position.value : form.elements.cover_position.value;
    preview.innerHTML = `<img src="${escapeText(url)}" alt="Selected ${kind === "picture" ? "profile picture" : "cover photo"} preview" style="object-position:${profileImagePosition(position)}">`;
  };
  const pictureInput = form.elements.photo;
  const coverInput = form.elements.cover_photo_file;
  const selectedFiles = { picture: null, cover: null };
  const uploadOptions = {
    picture: { input: pictureInput, bucket: "profile-pictures", remove: form.elements.remove_profile_picture },
    cover: { input: coverInput, bucket: "profile-covers", remove: form.elements.remove_cover_photo }
  };
  const openFilePicker = (fieldName) => {
    const input = form.elements[fieldName];
    input.value = "";
    input.click();
  };
  const handleSelectedFile = (kind, file) => {
    const options = uploadOptions[kind];
    const errorNode = form.querySelector(`[data-file-error="${kind}"]`);
    if (!file) return;
    try {
      validateUploadFile(options.bucket, file);
    } catch (error) {
      if (errorNode) {
        errorNode.textContent = error.message;
        errorNode.hidden = false;
      }
      options.input.value = "";
      return;
    }
    if (errorNode) {
      errorNode.textContent = "";
      errorNode.hidden = true;
    }
    selectedFiles[kind] = file;
    options.remove.checked = false;
    previewFile(kind, file);
    const fileName = form.querySelector(`[data-file-name="${kind}"]`);
    if (fileName) fileName.textContent = file.name;
  };
  pictureInput.addEventListener("change", () => handleSelectedFile("picture", pictureInput.files[0]));
  coverInput.addEventListener("change", () => handleSelectedFile("cover", coverInput.files[0]));
  form.querySelectorAll("[data-browse-file]").forEach((button) => {
    button.addEventListener("click", () => openFilePicker(button.dataset.browseFile));
  });
  form.querySelectorAll("[data-dropzone]").forEach((zone) => {
    const kind = zone.dataset.dropzone;
    zone.addEventListener("click", (event) => {
      if (event.target.closest("button")) return;
      openFilePicker(uploadOptions[kind].input.name);
    });
    zone.addEventListener("keydown", (event) => {
      if (event.target !== zone || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      openFilePicker(uploadOptions[kind].input.name);
    });
    zone.addEventListener("dragover", (event) => {
      event.preventDefault();
      zone.classList.add("is-dragover");
    });
    zone.addEventListener("dragleave", (event) => {
      if (!zone.contains(event.relatedTarget)) zone.classList.remove("is-dragover");
    });
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      zone.classList.remove("is-dragover");
      handleSelectedFile(kind, event.dataTransfer?.files?.[0]);
    });
  });
  [["profile_picture_position", "picture"], ["cover_position", "cover"]].forEach(([fieldName, kind]) => {
    form.elements[fieldName].addEventListener("change", () => {
      const image = previewFor(kind)?.querySelector("img");
      if (image) image.style.objectPosition = profileImagePosition(form.elements[fieldName].value);
    });
  });
  [["remove_profile_picture", "picture", pictureInput], ["remove_cover_photo", "cover", coverInput]].forEach(([fieldName, kind, input]) => {
    const checkbox = form.elements[fieldName];
    if (!checkbox) return;
    checkbox.addEventListener("change", () => {
      if (!checkbox.checked) {
        resetPreview(kind);
        return;
      }
      if (!window.confirm(`Remove this ${kind === "picture" ? "profile picture" : "cover photo"}?`)) {
        checkbox.checked = false;
        return;
      }
      input.value = "";
      selectedFiles[kind] = null;
      const fileName = form.querySelector(`[data-file-name="${kind}"]`);
      if (fileName) fileName.textContent = "No new photo selected";
      resetPreview(kind, true);
    });
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireAuth()) return;
    if (!nameInput.value.trim()) {
      nameInput.setCustomValidity("Please enter a name.");
      if (nameError) nameError.hidden = false;
      nameInput.reportValidity();
      nameInput.focus();
      return;
    }
    nameInput.setCustomValidity("");
    const controls = Array.from(form.querySelectorAll("input, select, textarea, button"));
    const disabledStates = controls.map((control) => control.disabled);
    controls.forEach((control) => { control.disabled = true; });
    form.setAttribute("aria-busy", "true");
    const status = form.querySelector(".profile-upload-feedback");
    const progress = form.querySelector(".profile-upload-progress");
    const uploaded = [];
    let profileSaved = false;
    try {
      const targetId = form.elements.profile_id.value;
      if (targetId !== session.user.id && !isAdmin()) throw new Error("Only an administrator can edit another contributor's profile.");
      const targetProfile = profiles.find((item) => item.id === targetId) || (profile?.id === targetId ? profile : null);
      if (targetId !== session.user.id && !targetProfile) throw new Error("That contributor profile could not be found.");
      let profilePicture = targetProfile?.profile_picture || null;
      let coverPhoto = targetProfile?.cover_photo || null;
      const file = selectedFiles.picture;
      const coverFile = selectedFiles.cover;
      const removePicture = Boolean(form.elements.remove_profile_picture?.checked);
      const removeCover = Boolean(form.elements.remove_cover_photo?.checked);
      if (file) {
        status.textContent = "Uploading profile picture…";
        progress.hidden = false;
        profilePicture = await uploadFile("profile-pictures", file, session.user.id);
        uploaded.push({ bucket: "profile-pictures", path: profilePicture });
      }
      else if (removePicture) profilePicture = null;
      if (coverFile) {
        status.textContent = "Uploading cover photo…";
        progress.hidden = false;
        coverPhoto = await uploadFile("profile-covers", coverFile, session.user.id);
        uploaded.push({ bucket: "profile-covers", path: coverPhoto });
      }
      else if (removeCover) coverPhoto = null;
      const updates = {
        full_name: form.elements.full_name.value.trim(),
        location: form.elements.location.value.trim() || null,
        tree_interests: form.elements.tree_interests.value.trim() || null,
        bio: form.elements.bio.value.trim() || null,
        community_role: form.elements.community_role.value.trim() || null,
        participation_reason: form.elements.participation_reason.value.trim() || null,
        profile_picture: profilePicture,
        cover_photo: coverPhoto,
        cover_position: profileImagePosition(form.elements.cover_position.value),
        profile_picture_position: profileImagePosition(form.elements.profile_picture_position.value),
        updated_at: new Date().toISOString()
      };
      status.textContent = "Saving profile changes…";
      let saveError;
      if (targetId === session.user.id && !targetProfile) {
        if (isAdmin()) throw new Error("Your administrator profile could not be found. Ask a project owner to restore it before editing.");
        const { error } = await crislynSupabase.from("profiles").insert({ ...updates, id: session.user.id, email: session.user.email, role: "member" });
        saveError = error;
      } else {
        const { data, error } = await crislynSupabase.from("profiles").update(updates).eq("id", targetId).select("id").maybeSingle();
        saveError = error;
        if (!saveError && !data) throw new Error("Supabase did not update this profile. Confirm the administrator role and try again.");
      }
      if (saveError) {
        console.error("Could not save contributor profile.", saveError);
        throw new Error(profileWriteErrorMessage(saveError));
      }
      profileSaved = true;
      const oldFiles = [];
      if (targetProfile?.profile_picture && targetProfile.profile_picture !== profilePicture && !/^https?:\/\//i.test(targetProfile.profile_picture)) {
        oldFiles.push({ bucket: "profile-pictures", path: targetProfile.profile_picture });
      }
      if (targetProfile?.cover_photo && targetProfile.cover_photo !== coverPhoto && !/^https?:\/\//i.test(targetProfile.cover_photo)) {
        oldFiles.push({ bucket: "profile-covers", path: targetProfile.cover_photo });
      }
      const cleanupWarnings = [];
      for (const oldFile of oldFiles) {
        try {
          const { error: removeError } = await crislynSupabase.storage.from(oldFile.bucket).remove([oldFile.path]);
          if (!removeError) continue;
          console.error(`Could not remove the replaced ${oldFile.bucket} image.`, removeError);
          cleanupWarnings.push(removeError.message);
        } catch (removeError) {
          console.error(`Could not remove the replaced ${oldFile.bucket} image.`, removeError);
          cleanupWarnings.push(removeError.message || "Storage cleanup failed.");
        }
      }
      if (targetId === session.user.id) {
        profile = { ...(profile || {}), ...updates, id: session.user.id, email: session.user.email, role: profile?.role || "member" };
        updateAuthUI();
      }
      const formWrapper = form.closest("#profile-form-wrap, #profile-detail-form-wrap");
      await loadData();
      form.dispatchEvent(new Event("profile-editor:close"));
      form.querySelectorAll("[data-profile-preview]").forEach((preview) => {
        if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
      });
      if (formWrapper?.isConnected) formWrapper.replaceChildren();
      status.textContent = "";
      showToast(cleanupWarnings.length ? "Profile updated. An old image could not be removed from storage." : "Profile updated.");
    } catch (error) {
      if (!profileSaved) {
        for (const file of uploaded) {
          try {
            const { error: cleanupError } = await crislynSupabase.storage.from(file.bucket).remove([file.path]);
            if (cleanupError) console.error("Could not clean up an image after the profile save failed.", cleanupError);
          } catch (cleanupError) {
            console.error("Could not clean up an image after the profile save failed.", cleanupError);
          }
        }
      }
      progress.hidden = true;
      const message = profileSaved
        ? "Profile saved, but the page could not refresh. Reload to see the latest information."
        : error.message || "Could not update the profile.";
      status.textContent = message;
      showToast(message);
    } finally {
      controls.forEach((control, index) => { control.disabled = disabledStates[index]; });
      form.removeAttribute("aria-busy");
      progress.hidden = true;
    }
  });
}

async function init() {
  initEvents();
  await loadAuth();
  await loadData();
  await Promise.all([loadSiteBackground(), loadDashboardHeroPhoto()]);
  showCurrentRoute(true);
}

init();
