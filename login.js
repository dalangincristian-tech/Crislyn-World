const config = window.CRISLYN_SUPABASE;
const crislynSupabase = window.supabase.createClient(config.url, config.anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

const form = document.querySelector("#login-form");
const emailInput = document.querySelector("#email");
const passwordInput = document.querySelector("#password");
const nameInput = document.querySelector("#full-name");
const errorMessage = document.querySelector("#login-error");
const statusMessage = document.querySelector("#login-status");
const submitButton = document.querySelector("#submit-login");
const passwordToggle = document.querySelector("#password-toggle");
const otpInputs = Array.from(document.querySelectorAll(".otp-digit"));
const otpEmail = document.querySelector("#otp-email");
const adminPromotionNote = document.querySelector("#admin-promotion-note");

let flow = "login";
let signupType = "community";
let pendingEmail = "";
let isSubmitting = false;

function savedBackgroundFallback() {
  try {
    const saved = localStorage.getItem("crislyn-world-canopy-photo");
    if (!saved) return null;
    try {
      const parsed = JSON.parse(saved);
      return parsed && typeof parsed === "object" && typeof parsed.url === "string" ? parsed : { url: saved, type: "image" };
    } catch {
      return { url: saved, type: "image" };
    }
  } catch (error) {
    console.error("Could not read the saved sign-in background.", error);
    return null;
  }
}

function applyLoginBackground(background) {
  if (!background?.url) return;
  try {
    const url = new URL(background.url, config.url);
    if (url.origin !== new URL(config.url).origin && url.origin !== window.location.origin) return;
    if (background.type === "video") {
      const video = document.querySelector("#login-atmosphere-video");
      video.onloadeddata = () => video.classList.add("ready");
      video.onerror = (error) => console.error("Could not load the site background video.", error);
      video.src = url.href;
      video.load();
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const playback = video.play();
        if (playback) playback.catch((error) => console.warn("Background video autoplay was blocked.", error));
      }
    } else {
      const image = document.querySelector("#login-atmosphere-photo");
      image.onload = () => image.classList.add("ready");
      image.onerror = (error) => console.error("Could not load the site background image.", error);
      image.src = url.href;
    }
  } catch (error) {
    console.error("Could not apply the site background.", error);
  }
}

async function loadLoginBackground() {
  try {
    const { data, error } = await crislynSupabase
      .from("site_settings")
      .select("media_path,media_type")
      .eq("setting_key", "background")
      .maybeSingle();
    if (error) throw error;
    if (data?.media_path) {
      const { data: publicMedia } = crislynSupabase.storage.from("site-media").getPublicUrl(data.media_path);
      applyLoginBackground({ url: publicMedia.publicUrl, type: data.media_type });
      return;
    }
    return;
  } catch (error) {
    console.error("Could not load the saved site background setting.", error);
    applyLoginBackground(savedBackgroundFallback());
  }
}

loadLoginBackground();

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.classList.remove("hidden");
  statusMessage.classList.add("hidden");
}

function showStatus(message) {
  statusMessage.textContent = message;
  statusMessage.classList.remove("hidden");
  errorMessage.classList.add("hidden");
}

function showRequestError(error, context, fallback) {
  console.error(context, error);
  const message = String(error?.message || "");
  if (/invalid login credentials/i.test(message)) {
    showError("That email and password do not match an account.");
  } else if (/(invalid|expired).*(otp|token|code)|(otp|token|code).*(invalid|expired)/i.test(message)) {
    showError("That code is invalid or has expired. Request a new one and try again.");
  } else if (/already registered|user already exists/i.test(message)) {
    showError("An account already uses this email. Try logging in instead.");
  } else if (error?.status || error?.code || error?.name?.includes("Auth")) {
    showError(fallback);
  } else {
    showError(message || fallback);
  }
}

function clearMessages() {
  errorMessage.classList.add("hidden");
  statusMessage.classList.add("hidden");
  adminPromotionNote.classList.add("hidden");
}

function toggleHidden(selector, hidden) {
  document.querySelector(selector).classList.toggle("hidden", hidden);
}

function clearOtp() {
  otpInputs.forEach((input) => { input.value = ""; });
}

function setFlow(nextFlow, options = {}) {
  flow = nextFlow;
  if (options.clearMessages !== false) clearMessages();

  const isLogin = flow === "login";
  const isSignup = flow === "signup";
  const isEmailEntry = isLogin || isSignup || flow === "forgot-email";
  const isPasswordEntry = isLogin || isSignup;
  const isOtp = flow === "signup-otp" || flow === "recovery-otp";
  const isRecoveryPassword = flow === "recovery-password";

  toggleHidden("#name-field", !isSignup);
  toggleHidden("#email-field", !isEmailEntry);
  toggleHidden("#password-field", !isPasswordEntry);
  toggleHidden("#login-options", !isLogin);
  toggleHidden("#otp-step", !isOtp);
  toggleHidden("#new-password-fields", !isRecoveryPassword);
  toggleHidden("#admin-setup-note", !isSignup || signupType !== "admin");
  toggleHidden("#signup-prompt", !isLogin);
  toggleHidden("#admin-prompt", !isLogin);
  toggleHidden("#return-login-prompt", isLogin);

  const titles = {
    login: ["Welcome back", "", "Log in"],
    signup: ["Create your account", "Enter your details to get started.", "Send verification code"],
    "signup-otp": ["Check your email", "Enter the code to verify your account.", "Verify code"],
    "forgot-email": ["Reset your password", "We’ll send a recovery code to your email.", "Send reset code"],
    "recovery-otp": ["Enter your code", "Enter the code from the recovery email.", "Verify code"],
    "recovery-password": ["Choose a new password", "Your code is verified. Set a new password below.", "Update password"]
  };
  const [title, intro, buttonText] = titles[flow];
  document.querySelector("#form-title").textContent = title;
  document.querySelector("#form-intro").textContent = intro;
  submitButton.textContent = buttonText;
  passwordInput.autocomplete = isSignup ? "new-password" : "current-password";
  passwordInput.required = isPasswordEntry;
  nameInput.required = isSignup;
  document.querySelector("#new-password").required = isRecoveryPassword;
  document.querySelector("#confirm-password").required = isRecoveryPassword;

  if (isOtp) {
    otpEmail.textContent = pendingEmail;
    clearOtp();
    window.setTimeout(() => otpInputs[0].focus(), 0);
  }
}

function getOtp() {
  return otpInputs.map((input) => input.value).join("");
}

function populateOtp(startIndex, value) {
  const digits = value.replace(/\D/g, "").slice(0, otpInputs.length);
  if (!digits) return;
  if (digits.length === otpInputs.length) {
    otpInputs.forEach((input, index) => { input.value = digits[index]; });
    otpInputs[otpInputs.length - 1].focus();
    return;
  }
  otpInputs[startIndex].value = digits[0];
  if (digits.length > 1) {
    digits.slice(1).split("").forEach((digit, offset) => {
      const target = otpInputs[startIndex + offset + 1];
      if (target) target.value = digit;
    });
  }
  otpInputs[Math.min(startIndex + digits.length, otpInputs.length - 1)].focus();
}

otpInputs.forEach((input, index) => {
  input.addEventListener("input", () => {
    const entered = input.value;
    input.value = "";
    populateOtp(index, entered);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Backspace" && !input.value && otpInputs[index - 1]) {
      otpInputs[index - 1].focus();
    } else if (event.key === "ArrowLeft" && otpInputs[index - 1]) {
      otpInputs[index - 1].focus();
    } else if (event.key === "ArrowRight" && otpInputs[index + 1]) {
      otpInputs[index + 1].focus();
    }
  });
  input.addEventListener("paste", (event) => {
    event.preventDefault();
    populateOtp(index, event.clipboardData.getData("text"));
  });
});

document.querySelector("#create-account").addEventListener("click", () => {
  signupType = "community";
  setFlow("signup");
});
document.querySelector("#create-admin").addEventListener("click", () => {
  signupType = "admin";
  setFlow("signup");
});
document.querySelector("#back-to-login").addEventListener("click", () => setFlow("login"));

passwordToggle.addEventListener("click", () => {
  const reveal = passwordInput.type === "password";
  passwordInput.type = reveal ? "text" : "password";
  passwordToggle.textContent = reveal ? "Hide" : "Show";
  passwordToggle.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
});

document.querySelector("#forgot-password").addEventListener("click", () => {
  const email = emailInput.value.trim();
  setFlow("forgot-email");
  if (email) emailInput.value = email;
  emailInput.focus();
});

document.querySelector("#resend-code").addEventListener("click", async () => {
  if (isSubmitting || !pendingEmail) return;
  isSubmitting = true;
  const resendButton = document.querySelector("#resend-code");
  resendButton.disabled = true;
  try {
    if (flow === "signup-otp") {
      const { error } = await crislynSupabase.auth.resend({
        type: "signup",
        email: pendingEmail
      });
      if (error) throw error;
    } else {
      const { error } = await crislynSupabase.auth.resetPasswordForEmail(pendingEmail);
      if (error) throw error;
    }
    showStatus("The request was received. Check your inbox and spam folder for the code.");
  } catch (error) {
    showRequestError(error, "Could not resend the authentication code.", "We couldn't resend the code. Check your email and try again.");
  } finally {
    isSubmitting = false;
    resendButton.disabled = false;
  }
});

async function completeAdminSetup() {
  const escapedEmail = pendingEmail.replace(/'/g, "''");
  const promotionSql = `UPDATE public.profiles SET role = 'admin' WHERE email = '${escapedEmail}';`;
  const { error } = await crislynSupabase.auth.signOut();
  if (error) throw error;
  setFlow("login");
  console.error("Manual administrator promotion is required after email verification.", promotionSql);
  adminPromotionNote.textContent = "Your email is verified. Contact the site administrator to finish setting up administrator access.";
  adminPromotionNote.classList.remove("hidden");
}

async function submitSignup(email, password, fullName) {
  if (fullName.length < 2) throw new Error("Enter your full name.");
  const { data, error } = await crislynSupabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName } }
  });
  if (error) throw error;
  if (!data.user) throw new Error("The account could not be created. Please try again.");

  pendingEmail = email;
  if (data.session) {
    if (signupType === "admin") {
      await completeAdminSetup();
    } else {
      window.location.href = "index.html";
    }
    return;
  }
  setFlow("signup-otp");
  showStatus("Your account request was received. Check your inbox and spam folder for a verification code.");
}

async function verifyOtp() {
  const token = getOtp();
  if (token.length !== 6 && token.length !== 8) {
    throw new Error("Enter all 6 or 8 digits of the verification code.");
  }

  const type = flow === "signup-otp" ? "email" : "recovery";
  const { error } = await crislynSupabase.auth.verifyOtp({
    email: pendingEmail,
    token,
    type
  });
  if (error) throw error;

  if (flow === "signup-otp") {
    if (signupType === "admin") {
      await completeAdminSetup();
    } else {
      window.location.href = "index.html";
    }
  } else {
    setFlow("recovery-password");
    showStatus("Code verified. Choose a new password.");
  }
}

async function requestPasswordReset(email) {
  const { error } = await crislynSupabase.auth.resetPasswordForEmail(email);
  if (error) throw error;
  pendingEmail = email;
  setFlow("recovery-otp");
  showStatus("If an account exists for this email, we have requested a recovery message. Check your inbox and spam folder.");
}

async function updatePassword() {
  const newPassword = document.querySelector("#new-password").value;
  const confirmPassword = document.querySelector("#confirm-password").value;
  if (newPassword.length < 6) throw new Error("Password must contain at least 6 characters.");
  if (newPassword !== confirmPassword) throw new Error("The passwords do not match.");

  const { error } = await crislynSupabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
  const { error: signOutError } = await crislynSupabase.auth.signOut();
  if (signOutError) throw signOutError;
  form.reset();
  setFlow("login");
  showStatus("Password updated. You can now log in with your new password.");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isSubmitting) return;
  clearMessages();

  try {
    if (flow === "signup-otp" || flow === "recovery-otp") {
      isSubmitting = true;
      submitButton.disabled = true;
      await verifyOtp();
      return;
    }

    if (flow === "recovery-password") {
      isSubmitting = true;
      submitButton.disabled = true;
      await updatePassword();
      return;
    }

    const email = emailInput.value.trim().toLowerCase();
    if (!emailInput.validity.valid) throw new Error("Enter a valid email address.");

    if (flow === "forgot-email") {
      isSubmitting = true;
      submitButton.disabled = true;
      await requestPasswordReset(email);
      return;
    }

    const password = passwordInput.value;
    if (password.length < 6) throw new Error("Password must contain at least 6 characters.");

    isSubmitting = true;
    submitButton.disabled = true;
    if (flow === "signup") {
      await submitSignup(email, password, nameInput.value.trim());
    } else {
      const { error } = await crislynSupabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      window.location.href = "index.html";
    }
  } catch (error) {
    showRequestError(error, "Authentication request failed.", "We couldn't complete that request. Check your details and try again.");
  } finally {
    isSubmitting = false;
    submitButton.disabled = false;
  }
});

crislynSupabase.auth.getSession().then(({ data, error }) => {
  if (error) {
    showRequestError(error, "Could not check the current session.", "We couldn't check your sign-in status. Please refresh and try again.");
  } else if (data.session) {
    window.location.href = "index.html";
  }
}).catch((error) => {
  showRequestError(error, "Could not check the current session.", "We couldn't check your sign-in status. Please refresh and try again.");
});
