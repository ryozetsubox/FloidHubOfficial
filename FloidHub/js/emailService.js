/**
 * FloidHub — Layanan Pengiriman OTP & Laporan via EmailJS
 */

window.FloidEmail = (function () {
  const cfg = window.FLOID_CONFIG.EMAILJS;
  let initialized = false;

  function isConfigured() {
    return (
      cfg.PUBLIC_KEY &&
      cfg.SERVICE_ID &&
      cfg.TEMPLATE_OTP_ID &&
      !cfg.PUBLIC_KEY.startsWith("YOUR_") &&
      !cfg.SERVICE_ID.startsWith("YOUR_") &&
      !cfg.TEMPLATE_OTP_ID.startsWith("YOUR_")
    );
  }

  function ensureInit() {
    if (!initialized && window.emailjs && isConfigured()) {
      window.emailjs.init({ publicKey: cfg.PUBLIC_KEY });
      initialized = true;
    }
  }

  function generateOtpCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  /**
   * Mengirim kode OTP 6 digit ke email pendaftar / user reset password via EmailJS
   */
  async function sendOtpEmail(toEmail, toName, otpCode, purposeLabel) {
    ensureInit();

    if (!isConfigured() || !window.emailjs) {
      // Mode pengembang apabila kunci EmailJS di js/config.js belum diisi
      console.warn(
        "[FloidHub EmailJS] Kunci EmailJS di js/config.js belum diisi. Kode OTP simulasi:",
        otpCode
      );
      return {
        sentViaEmailJS: false,
        fallbackOtp: otpCode
      };
    }

    const templateParams = {
      to_email: toEmail,
      email: toEmail,
      to_name: toName || toEmail.split("@")[0],
      otp_code: otpCode,
      code: otpCode,
      purpose: purposeLabel || "Verifikasi Akun FloidHub",
      app_name: window.FLOID_CONFIG.APP_NAME
    };

    await window.emailjs.send(cfg.SERVICE_ID, cfg.TEMPLATE_OTP_ID, templateParams);
    return {
      sentViaEmailJS: true,
      fallbackOtp: null
    };
  }

  /**
   * Mengirim laporan pelanggaran postingan secara diam-diam ke email Developer
   */
  async function sendDeveloperReport(reportPayload) {
    ensureInit();
    const devs = window.FLOID_CONFIG.DEVELOPER_REPORT_EMAILS;
    const tplId =
      cfg.TEMPLATE_REPORT_ID && !cfg.TEMPLATE_REPORT_ID.startsWith("YOUR_")
        ? cfg.TEMPLATE_REPORT_ID
        : cfg.TEMPLATE_OTP_ID;

    if (!isConfigured() || !window.emailjs) {
      console.info("[FloidHub Report Log]", devs, reportPayload);
      return false;
    }

    const recipients = [devs.primaryDevEmail, devs.secondaryDevEmail].filter(Boolean);
    for (const devEmail of recipients) {
      try {
        await window.emailjs.send(cfg.SERVICE_ID, tplId, {
          to_email: devEmail,
          to_name: "Developer FloidHub",
          purpose: "Laporan Pelanggaran Postingan: " + reportPayload.reason,
          otp_code: reportPayload.postId,
          message: `Pelapor: ${reportPayload.reporter} | Target: ${reportPayload.author} | Alasan: ${reportPayload.reason} | Catatan: ${reportPayload.note || "-"} | Isi: ${reportPayload.excerpt}`,
          app_name: window.FLOID_CONFIG.APP_NAME
        });
      } catch (err) {
        console.error("Gagal kirim email laporan ke", devEmail, err);
      }
    }
    return true;
  }

  return {
    isConfigured,
    generateOtpCode,
    sendOtpEmail,
    sendDeveloperReport
  };
})();
