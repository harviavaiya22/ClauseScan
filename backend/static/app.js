
"use strict";

/* ==========================================
   CLAUSESCAN - FRONTEND APPLICATION
   Backend: FastAPI
   AI Model: all-MiniLM-L6-v2
========================================== */

const API = "/api/v1";

const MAX_FILE_SIZE = 3 * 1024 * 1024;

let selectedFile = null;
let currentContractId = null;
let currentPage = 1;
const pageSize = 10;
let totalPages = 1;
let allContracts = [];
let allTemplates = [];

/* ==========================================
   DOM HELPERS
========================================== */

const $ = (id) => document.getElementById(id);

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function showToast(message, type = "success") {
    const toast = $("toast");

    toast.textContent = message;
    toast.className = "toast show";

    if (type === "error") {
        toast.classList.add("error");
    }

    clearTimeout(showToast.timer);

    showToast.timer = setTimeout(() => {
        toast.className = "toast";
    }, 3500);
}

function formatDate(value) {
    if (!value) return "N/A";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "N/A";

    return date.toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function formatSize(bytes) {
    return bytes < 1024 * 1024
        ? `${(bytes / 1024).toFixed(1)} KB`
        : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function riskClass(level) {
    return String(level || "LOW").toLowerCase();
}

function getRiskColor(level) {
    switch (String(level).toUpperCase()) {
        case "HIGH":
            return "#e45362";
        case "MEDIUM":
            return "#e99a39";
        default:
            return "#25a77b";
    }
}

async function apiRequest(url, options = {}) {
    const response = await fetch(API + url, options);

    let data;

    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (!response.ok) {
        const message =
            typeof data.detail === "string"
                ? data.detail
                : JSON.stringify(data.detail || data);

        throw new Error(message || `Request failed: ${response.status}`);
    }

    return data;
}

/* ==========================================
   NAVIGATION
========================================== */

const sections = {
    dashboard: "dashboardSection",
    analyzer: "dashboardSection",
    history: "historySection",
    templates: "templatesSection"
};

function navigate(section) {
    const target = sections[section] || sections.dashboard;

    document.querySelectorAll(".page-section").forEach(element => {
        element.classList.add("hidden");
    });

    $(target).classList.remove("hidden");

    document.querySelectorAll(".nav-item").forEach(item => {
        item.classList.toggle(
            "active",
            item.dataset.section === section
        );
    });

    const titles = {
        dashboard: "Contract Intelligence Dashboard",
        analyzer: "Contract Analyzer",
        history: "Contract History",
        templates: "Clause Template Management"
    };

    $("pageTitle").textContent = titles[section] || titles.dashboard;
    $("breadcrumbName").textContent = titles[section] || "Dashboard";

    if (section === "history") {
        loadContracts();
    }

    if (section === "templates") {
        loadTemplates();
    }

    if (section === "dashboard") {
        loadDashboardStats();
    }

    $("sidebar").classList.remove("mobile-open");

    if (section === "analyzer") {
        $("dropZone").scrollIntoView({
            behavior: "smooth",
            block: "center"
        });
    }
}

document.querySelectorAll(".nav-item").forEach(item => {
    item.addEventListener("click", event => {
        event.preventDefault();
        navigate(item.dataset.section);
    });
});

$("newAnalysisBtn").addEventListener("click", () => {
    navigate("analyzer");
});

$("historyAnalyzeBtn").addEventListener("click", () => {
    navigate("analyzer");
});

$("mobileMenu").addEventListener("click", () => {
    $("sidebar").classList.toggle("mobile-open");
});

/* ==========================================
   PDF FILE SELECTION
========================================== */

function validatePDF(file) {
    if (!file) {
        showToast("Please select a PDF file.", "error");
        return false;
    }

    const extensionValid = file.name.toLowerCase().endsWith(".pdf");
    const mimeValid = file.type === "application/pdf";

    if (!extensionValid || (file.type && !mimeValid)) {
        showToast("Only valid PDF files are accepted.", "error");
        return false;
    }

    if (file.size === 0) {
        showToast("The selected file is empty.", "error");
        return false;
    }

    if (file.size > MAX_FILE_SIZE) {
        showToast("File size must not exceed 3 MB.", "error");
        return false;
    }

    return true;
}

function selectFile(file) {
    if (!validatePDF(file)) return;

    selectedFile = file;

    $("fileName").textContent = file.name;
    $("fileSize").textContent = formatSize(file.size);

    $("selectedFile").classList.remove("hidden");
    $("analyzeBtn").disabled = false;

    $("resultsSection").classList.add("hidden");

    showToast("PDF selected successfully.");
}

$("browseBtn").addEventListener("click", () => {
    $("pdfInput").click();
});

$("dropZone").addEventListener("click", event => {
    if (
        event.target.closest("button") ||
        event.target.closest("input")
    ) {
        return;
    }

    $("pdfInput").click();
});

$("pdfInput").addEventListener("change", event => {
    const file = event.target.files[0];

    if (file) selectFile(file);

    // Allow selecting the same file again.
    event.target.value = "";
});

$("removeFile").addEventListener("click", () => {
    selectedFile = null;

    $("selectedFile").classList.add("hidden");
    $("analyzeBtn").disabled = true;
});

const dropZone = $("dropZone");

["dragenter", "dragover"].forEach(eventName => {
    dropZone.addEventListener(eventName, event => {
        event.preventDefault();
        dropZone.classList.add("drag-over");
    });
});

["dragleave", "drop"].forEach(eventName => {
    dropZone.addEventListener(eventName, event => {
        event.preventDefault();
        dropZone.classList.remove("drag-over");
    });
});

dropZone.addEventListener("drop", event => {
    const file = event.dataTransfer.files[0];

    if (file) selectFile(file);
});

/* ==========================================
   PDF UPLOAD AND CONTRACT ANALYSIS
========================================== */

function setProgress(percent, message) {
    $("progressArea").classList.remove("hidden");

    $("progressPercent").textContent = `${Math.round(percent)}%`;
    $("progressFill").style.width = `${percent}%`;
    $("progressText").textContent = message;
}

function analyzeContract() {
    if (!selectedFile || !validatePDF(selectedFile)) return;

    const formData = new FormData();

    // Exact FastAPI parameter name: file
    formData.append("file", selectedFile);

    const xhr = new XMLHttpRequest();

    $("analyzeBtn").disabled = true;
    $("progressArea").classList.remove("hidden");

    setProgress(0, "Uploading contract...");
    $("processingMessage").textContent = "Sending PDF to FastAPI...";

    xhr.open("POST", `${API}/contracts/analyze`);

    xhr.upload.addEventListener("progress", event => {
        if (event.lengthComputable) {
            const percentage = (event.loaded / event.total) * 100;

            setProgress(
                percentage,
                percentage >= 100
                    ? "Upload complete..."
                    : "Uploading contract..."
            );

            $("processingMessage").textContent =
                percentage >= 100
                    ? "MiniLM is analyzing contract clauses..."
                    : "Uploading PDF to server...";
        }
    });

    xhr.onload = () => {
        $("analyzeBtn").disabled = false;

        let response;

        try {
            response = JSON.parse(xhr.responseText);
        } catch {
            response = {};
        }

        if (xhr.status >= 200 && xhr.status < 300) {
            setProgress(100, "Analysis completed!");

            $("processingMessage").textContent =
                "Contract analysis successfully completed.";

            renderAnalysis(response);

            selectedFile = null;
            $("selectedFile").classList.add("hidden");

            $("resultsSection").classList.remove("hidden");

            $("resultsSection").scrollIntoView({
                behavior: "smooth",
                block: "start"
            });

            showToast("Contract analyzed successfully!");

            loadDashboardStats();
        } else {
            const message =
                typeof response.detail === "string"
                    ? response.detail
                    : JSON.stringify(response.detail || response);

            showToast(
                message || `Analysis failed (${xhr.status})`,
                "error"
            );

            $("progressArea").classList.add("hidden");
        }
    };

    xhr.onerror = () => {
        $("analyzeBtn").disabled = false;
        $("progressArea").classList.add("hidden");

        showToast(
            "Cannot connect to the backend. Check FastAPI.",
            "error"
        );
    };

    xhr.onabort = () => {
        $("analyzeBtn").disabled = false;
        showToast("Upload cancelled.", "error");
    };

    xhr.send(formData);
}

$("analyzeBtn").addEventListener("click", analyzeContract);

/* ==========================================
   RENDER CONTRACT ANALYSIS
========================================== */

function renderAnalysis(data) {
    currentContractId = data.contract_id;

    $("resultFilename").textContent = data.filename || "Contract";

    $("contractId").textContent =
        `Contract ID: ${data.contract_id || "N/A"}`;

    $("analysisDate").textContent =
        `Analyzed: ${formatDate(data.created_at)}`;

    const score = Math.max(
        0,
        Math.min(100, Number(data.contract_risk_score) || 0)
    );

    const level = String(data.risk_level || "LOW").toUpperCase();
    const color = getRiskColor(level);

    // Update circular gauge.
    $("riskGauge").style.setProperty(
        "--score-angle",
        `${score * 3.6}deg`
    );

    $("riskGauge").style.setProperty("--gauge-color", color);

    $("riskScore").textContent = score.toFixed(1);

    $("riskDescription").textContent =
        `${level} Risk`;

    $("riskDot").style.background = color;

    $("resultRiskBadge").textContent = `${level} RISK`;
    $("resultRiskBadge").className =
        `risk-badge ${riskClass(level)}`;

    // Missing mandatory clauses.
    renderMissingProvisions(data.missing_mandatory || []);

    // Flagged risk clauses.
    renderFlaggedClauses(data.clauses_flagged || []);

    $("resultsSection").classList.remove("hidden");
}

/* ==========================================
   MISSING MANDATORY PROVISIONS
========================================== */

function renderMissingProvisions(provisions) {
    $("missingCount").textContent = provisions.length;

    if (!provisions.length) {
        $("missingList").innerHTML = `
            <div class="empty-state">
                ✓ No missing mandatory provisions detected.
            </div>
        `;

        return;
    }

    $("missingList").innerHTML = provisions.map(item => `
        <div class="missing-item">
            <strong>⚠ ${escapeHTML(item.category)}</strong>

            <p>
                Expected provision:
                ${escapeHTML(item.template_title)}
            </p>

            <p>
                Highest similarity found:
                ${(Number(item.highest_similarity_found) * 100).toFixed(1)}%
            </p>
        </div>
    `).join("");
}

/* ==========================================
   FLAGGED CLAUSES
========================================== */

function renderFlaggedClauses(clauses) {
    $("flaggedCount").textContent = clauses.length;

    if (!clauses.length) {
        $("clauseList").innerHTML = `
            <div class="empty-state">
                No elevated-risk clauses detected.
            </div>
        `;

        return;
    }

    $("clauseList").innerHTML = clauses.map((clause, index) => {
        const severity = String(
            clause.severity || "LOW"
        ).toUpperCase();

        const similarity = Math.max(
            0,
            Math.min(1, Number(clause.similarity) || 0)
        );

        return `
            <article class="clause-card">

                <div class="clause-top">

                    <div class="clause-category">
                        ${index + 1}. ${escapeHTML(clause.category)}
                    </div>

                    <div class="clause-tags">
                        <span class="risk-tag ${riskClass(severity)}">
                            ${escapeHTML(severity)}
                        </span>
                    </div>

                </div>

                <div class="clause-text">
                    ${escapeHTML(clause.clause_text)}
                </div>

                <div class="clause-meta">

                    <span>
                        Matched Template:
                        <strong>${escapeHTML(clause.matched_template)}</strong>
                    </span>

                    <span>
                        Semantic Similarity:
                        <strong>${(similarity * 100).toFixed(2)}%</strong>
                    </span>

                </div>

            </article>
        `;
    }).join("");
}

/* ==========================================
   DASHBOARD STATISTICS
========================================== */

async function loadDashboardStats() {
    try {
        const [stats, templates] = await Promise.all([
            apiRequest("/contracts/stats"),
            apiRequest("/clauses")
        ]);

        $("totalContracts").textContent =
            stats.total_contracts ?? 0;

        $("averageRisk").textContent =
            Number(stats.average_risk_score || 0).toFixed(1);

        const categories =
            stats.flagged_category_breakdown || [];

        $("flaggedCategories").textContent = categories.length;

        $("templateCount").textContent = templates.length;

        renderCategoryBreakdown(categories);

    } catch (error) {
        console.error("Dashboard statistics error:", error);

        showToast(
            "Unable to load dashboard statistics. Check backend connection.",
            "error"
        );
    }
}

function renderCategoryBreakdown(categories) {
    const container = $("categoryBreakdown");

    if (!categories.length) {
        container.innerHTML = `
            <div class="empty-state">
                No risk categories available yet.
            </div>
        `;

        return;
    }

    const maximum = Math.max(
        ...categories.map(item => Number(item.occurrence_count) || 0),
        1
    );

    container.innerHTML = categories.map(item => {
        const count = Number(item.occurrence_count) || 0;
        const percentage = (count / maximum) * 100;

        return `
            <div class="category-row">

                <span class="category-name">
                    ${escapeHTML(item._id)}
                </span>

                <div class="category-bar">
                    <div
                        class="category-bar-fill"
                        style="width:${percentage}%"
                    ></div>
                </div>

                <span class="category-value">${count}</span>

            </div>
        `;
    }).join("");
}

/* ==========================================
   CONTRACT HISTORY
========================================== */

async function loadContracts() {
    try {
        const risk = $("riskFilter").value;

        let query =
            `?page=${currentPage}&page_size=${pageSize}`;

        if (risk) {
            query += `&risk_level=${encodeURIComponent(risk)}`;
        }

        const data = await apiRequest(`/contracts${query}`);

        allContracts = data.items || [];

        totalPages = Math.max(
            1,
            Math.ceil(data.total / pageSize)
        );

        renderContracts(allContracts);

        $("pageInfo").textContent =
            `Page ${currentPage} of ${totalPages}`;

        $("prevPage").disabled = currentPage <= 1;
        $("nextPage").disabled = currentPage >= totalPages;

    } catch (error) {
        console.error("Contract history error:", error);

        $("historyTable").innerHTML = `
            <tr>
                <td colspan="7" class="empty-state">
                    Failed to load contracts.
                </td>
            </tr>
        `;

        showToast(error.message, "error");
    }
}

function renderContracts(contracts) {
    const search = $("historySearch").value.toLowerCase();

    const filtered = contracts.filter(contract =>
        contract.filename.toLowerCase().includes(search)
    );

    if (!filtered.length) {
        $("historyTable").innerHTML = `
            <tr>
                <td colspan="7" class="empty-state">
                    No contracts found.
                </td>
            </tr>
        `;

        return;
    }

    $("historyTable").innerHTML = filtered.map(contract => `
        <tr>

            <td class="filename-cell">
                ${escapeHTML(contract.filename)}
            </td>

            <td>
                <strong>
                    ${Number(contract.contract_risk_score).toFixed(1)}
                </strong>
            </td>

            <td>
                <span class="risk-tag ${riskClass(contract.risk_level)}">
                    ${escapeHTML(contract.risk_level)}
                </span>
            </td>

            <td>${contract.flagged_count}</td>

            <td>${contract.missing_count}</td>

            <td>${formatDate(contract.created_at)}</td>

            <td>
                <div class="table-actions">

                    <button
                        class="small-action"
                        data-action="view"
                        data-id="${escapeHTML(contract.contract_id)}"
                    >
                        View
                    </button>

                    <button
                        class="small-action delete"
                        data-action="delete"
                        data-id="${escapeHTML(contract.contract_id)}"
                    >
                        Delete
                    </button>

                </div>
            </td>

        </tr>
    `).join("");
}

$("historyTable").addEventListener("click", async event => {
    const button = event.target.closest("button[data-action]");

    if (!button) return;

    const id = button.dataset.id;
    const action = button.dataset.action;

    if (action === "view") {
        await viewContract(id);
    }

    if (action === "delete") {
        await deleteContract(id);
    }
});

/* ==========================================
   GET CONTRACT DETAILS
========================================== */

async function viewContract(id) {
    try {
        const data = await apiRequest(`/contracts/${encodeURIComponent(id)}`);

        renderAnalysis(data);

        navigate("dashboard");

        $("resultsSection").classList.remove("hidden");

        $("resultsSection").scrollIntoView({
            behavior: "smooth",
            block: "start"
        });

    } catch (error) {
        showToast(error.message, "error");
    }
}

/* ==========================================
   DELETE CONTRACT
========================================== */

async function deleteContract(id) {
    const confirmed = window.confirm(
        "Are you sure you want to delete this contract analysis?"
    );

    if (!confirmed) return;

    try {
        await apiRequest(`/contracts/${encodeURIComponent(id)}`, {
            method: "DELETE"
        });

        showToast("Contract deleted successfully.");

        await loadContracts();
        await loadDashboardStats();

    } catch (error) {
        showToast(error.message, "error");
    }
}

/* ==========================================
   HISTORY FILTERS AND PAGINATION
========================================== */

$("riskFilter").addEventListener("change", () => {
    currentPage = 1;
    loadContracts();
});

$("historySearch").addEventListener("input", () => {
    renderContracts(allContracts);
});

$("refreshHistory").addEventListener("click", loadContracts);

$("prevPage").addEventListener("click", () => {
    if (currentPage > 1) {
        currentPage--;
        loadContracts();
    }
});

$("nextPage").addEventListener("click", () => {
    if (currentPage < totalPages) {
        currentPage++;
        loadContracts();
    }
});

/* ==========================================
   TEMPLATE DRAWER
========================================== */

function openDrawer() {
    $("drawerOverlay").classList.remove("hidden");

    requestAnimationFrame(() => {
        $("templateDrawer").classList.add("open");
    });
}

function closeDrawer() {
    $("templateDrawer").classList.remove("open");

    setTimeout(() => {
        $("drawerOverlay").classList.add("hidden");
    }, 300);
}

$("openTemplateDrawer").addEventListener("click", openDrawer);
$("closeTemplateDrawer").addEventListener("click", closeDrawer);
$("cancelTemplate").addEventListener("click", closeDrawer);
$("drawerOverlay").addEventListener("click", closeDrawer);

$("templateForm").addEventListener("submit", async event => {
    event.preventDefault();

    const payload = {
        title: $("templateTitle").value.trim(),
        category: $("templateCategory").value.trim(),
        type: $("templateType").value,
        reference_text: $("templateReference").value.trim(),
        weight: Number($("templateWeight").value)
    };

    if (
        !payload.title ||
        !payload.category ||
        payload.reference_text.length < 10
    ) {
        showToast("Please complete all template fields.", "error");
        return;
    }

    if (
        !Number.isFinite(payload.weight) ||
        payload.weight < 0.1 ||
        payload.weight > 5
    ) {
        showToast("Weight must be between 0.1 and 5.", "error");
        return;
    }

    const button = $("saveTemplateBtn");

    button.disabled = true;
    button.textContent = "Saving...";

    try {
        // Exact backend request structure.
        await apiRequest("/clauses", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        });

        showToast("Clause template saved successfully.");

        $("templateForm").reset();
        $("templateWeight").value = "1.0";

        closeDrawer();

        await loadTemplates();
        await loadDashboardStats();

    } catch (error) {
        showToast(error.message, "error");
    } finally {
        button.disabled = false;
        button.textContent = "Save Template";
    }
});

/* ==========================================
   LOAD AND DISPLAY TEMPLATES
========================================== */

async function loadTemplates() {
    try {
        allTemplates = await apiRequest("/clauses");

        renderTemplates(allTemplates);

        const riskCount = allTemplates.filter(
            item => item.type === "RISK"
        ).length;

        const mandatoryCount = allTemplates.filter(
            item => item.type === "MANDATORY"
        ).length;

        $("riskTemplateCount").textContent = riskCount;
        $("mandatoryTemplateCount").textContent = mandatoryCount;
        $("templateCount").textContent = allTemplates.length;

    } catch (error) {
        console.error("Template loading error:", error);

        $("templateList").innerHTML = `
            <div class="empty-state">
                Failed to load clause templates.
            </div>
        `;

        showToast(error.message, "error");
    }
}

function renderTemplates(templates) {
    const search = $("templateSearch").value.toLowerCase();
    const type = $("templateTypeFilter").value;

    const filtered = templates.filter(item => {
        const matchesSearch =
            item.title.toLowerCase().includes(search) ||
            item.category.toLowerCase().includes(search);

        const matchesType =
            !type || item.type === type;

        return matchesSearch && matchesType;
    });

    if (!filtered.length) {
        $("templateList").innerHTML = `
            <div class="empty-state">
                No matching templates found.
            </div>
        `;

        return;
    }

    $("templateList").innerHTML = filtered.map(item => `
        <article class="template-card">

            <div class="template-card-top">

                <h3>${escapeHTML(item.title)}</h3>

                <span class="template-type ${item.type === "MANDATORY" ? "mandatory" : ""}">
                    ${escapeHTML(item.type)}
                </span>

            </div>

            <div class="template-card-meta">

                <span class="risk-tag low">
                    ${escapeHTML(item.category)}
                </span>

                <span class="template-weight">
                    Weight: ${Number(item.weight).toFixed(1)}
                </span>

            </div>

            <p>${escapeHTML(item.reference_text)}</p>

            <div class="template-card-meta">
                <span class="template-weight">
                    Created: ${formatDate(item.created_at)}
                </span>
            </div>

        </article>
    `).join("");
}

$("templateSearch").addEventListener("input", () => {
    renderTemplates(allTemplates);
});

$("templateTypeFilter").addEventListener("change", () => {
    renderTemplates(allTemplates);
});

/* ==========================================
   INITIALIZATION
========================================== */

async function initializeApp() {
    console.log("ClauseScan frontend initialized.");

    await Promise.all([
        loadDashboardStats(),
        loadTemplates()
    ]);
}

document.addEventListener("DOMContentLoaded", initializeApp);
