import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const EXTENSION_NAME = "ExportAPIHelper";
const CSS = `
/* ===== Export Helper floating panel ===== */
#export-helper-panel {
  position: fixed;
  top: 50%;
  right: 16px;
  transform: translateY(-50%);
  z-index: 9999;
  display: flex;
  flex-direction: column;
  gap: 0;
  background: var(--comfy-menu-bg, #2b2b2b);
  border: 1px solid var(--border-color, #444);
  border-radius: 10px;
  padding: 6px;
  box-shadow: 0 4px 24px rgba(0,0,0,0.4);
  user-select: none;
  transition: opacity 0.2s;
}
#export-helper-panel.collapsed > .ehp-btn-row {
  display: none;
}
#export-helper-panel.collapsed {
  border-radius: 8px;
}

/* Title / toggle row */
.ehp-title {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 4px 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--input-text, #ddd);
  cursor: pointer;
  white-space: nowrap;
  letter-spacing: 0.5px;
}
.ehp-title:hover { opacity: 0.8; }
.ehp-title .arrow {
  font-size: 10px;
  transition: transform 0.2s;
}
#export-helper-panel.collapsed .ehp-title .arrow {
  transform: rotate(180deg);
}

/* Buttons */
.ehp-btn-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 4px;
}
.ehp-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border: none;
  border-radius: 7px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  color: #fff;
  transition: filter 0.15s, transform 0.1s;
  white-space: nowrap;
  min-width: 160px;
}
.ehp-btn:hover { filter: brightness(1.2); }
.ehp-btn:active { transform: scale(0.97); }
.ehp-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  filter: none;
  transform: none;
}

.ehp-btn.api   { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); }
.ehp-btn.png   { background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%); }
.ehp-btn.both  { background: linear-gradient(135deg, #4facfe 0%, #00f2fe 100%); color: #1a1a2e; }

.ehp-btn .icon { font-size: 16px; flex-shrink: 0; }
.ehp-btn .label { flex: 1; text-align: left; }

/* Toast notification */
.ehp-toast {
  position: fixed;
  bottom: 80px;
  right: 20px;
  z-index: 99999;
  padding: 10px 20px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  color: #fff;
  animation: ehp-fadein 0.3s, ehp-fadeout 0.3s 2.2s forwards;
  pointer-events: none;
}
.ehp-toast.success { background: #27ae60; }
.ehp-toast.error   { background: #e74c3c; }
.ehp-toast.info    { background: #2980b9; }

@keyframes ehp-fadein  { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:translateY(0); } }
@keyframes ehp-fadeout { from { opacity:1; } to { opacity:0; } }
`;

// ─── Helpers ──────────────────────────────────────────────

function toast(msg, type = "success") {
    const el = document.createElement("div");
    el.className = `ehp-toast ${type}`;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2600);
}

function getWorkflowName() {
    // ComfyUI title format:
    //   " *workflow_name - ComfyUI"  (unsaved changes, leading " *")
    //   "workflow_name - ComfyUI"    (saved)
    //   "[30%]workflow_name - ComfyUI" (during execution)
    //   "ComfyUI"                    (no workflow)
    const title = document.title || "";

    // Strip the " - ComfyUI" suffix
    const match = title.match(/^(.+?)\s*[-–]\s*ComfyUI\s*$/);
    let name = match ? match[1] : "";

    // Strip leading dirty/progress indicators:  " *", "[30%]", "[100%][2 nodes running]"
    name = name.replace(/^[\s*]+/, "")           // remove leading spaces and asterisks
               .replace(/^\[.*?\]\s*/g, "")      // remove [progress%] blocks
               .trim();

    // Remove file extension if present
    name = name.replace(/\.(json|png|svg)$/i, "");

    // Sanitize: remove characters invalid in filenames
    name = name.replace(/[<>:"/\\|?*]/g, "").trim();

    return name || "workflow";
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    Object.assign(a, { href: url, download: filename, style: "display:none" });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 100);
}

// ─── LoadImage replacement logic ─────────────────────────

function replaceLoadImageInputs(output) {
    const loadImageNodes = [];
    for (const [nodeId, node] of Object.entries(output)) {
        if (
            node.class_type === "LoadImage" &&
            node.inputs &&
            typeof node.inputs.image === "string"
        ) {
            loadImageNodes.push({ nodeId: parseInt(nodeId, 10), node });
        }
    }
    if (loadImageNodes.length === 0) return;

    loadImageNodes.sort((a, b) => a.nodeId - b.nodeId);
    const count = loadImageNodes.length;

    if (count === 1) {
        loadImageNodes[0].node.inputs.image = "{input_image}";
    } else if (count === 2) {
        loadImageNodes[0].node.inputs.image = "{input_image_l}";
        loadImageNodes[1].node.inputs.image = "{input_image_r}";
    } else if (count === 3) {
        loadImageNodes[0].node.inputs.image = "{input_image_l}";
        loadImageNodes[1].node.inputs.image = "{input_image_m}";
        loadImageNodes[2].node.inputs.image = "{input_image_r}";
    } else {
        for (let i = 0; i < count; i++) {
            loadImageNodes[i].node.inputs.image = `{input_image_${i + 1}}`;
        }
    }
    console.log(`[${EXTENSION_NAME}] Replaced ${count} LoadImage node(s)`);
}

// ─── Export: API JSON (with LoadImage replacement) ───────

async function exportApiJson() {
    try {
        const result = await app.graphToPrompt();
        if (!result || !result.output) {
            toast("No workflow to export", "error");
            return null;
        }
        // Deep clone to avoid mutating the live graph
        const output = JSON.parse(JSON.stringify(result.output));
        replaceLoadImageInputs(output);
        const jsonStr = JSON.stringify(output, null, 2);
        return { json: jsonStr, blob: new Blob([jsonStr], { type: "application/json" }) };
    } catch (e) {
        console.error(`[${EXTENSION_NAME}] Export API error:`, e);
        toast("Export API failed: " + e.message, "error");
        return null;
    }
}

// ─── Export: PNG workflow image ───────────────────────────

class PngExporter {
    getBounds() {
        const bounds = app.graph._nodes.reduce(
            (p, n) => {
                if (n.pos[0] < p[0]) p[0] = n.pos[0];
                if (n.pos[1] < p[1]) p[1] = n.pos[1];
                const b = n.getBounding();
                const r = n.pos[0] + b[2];
                const bt = n.pos[1] + b[3];
                if (r > p[2]) p[2] = r;
                if (bt > p[3]) p[3] = bt;
                return p;
            },
            [99999, 99999, -99999, -99999]
        );
        bounds[0] -= 100;
        bounds[1] -= 100;
        bounds[2] += 100;
        bounds[3] += 100;
        return bounds;
    }

    saveState() {
        this.state = {
            scale: app.canvas.ds.scale,
            width: app.canvas.canvas.width,
            height: app.canvas.canvas.height,
            offset: app.canvas.ds.offset,
            transform: app.canvas.canvas.getContext("2d").getTransform(),
        };
    }

    restoreState() {
        app.canvas.ds.scale = this.state.scale;
        app.canvas.canvas.width = this.state.width;
        app.canvas.canvas.height = this.state.height;
        app.canvas.ds.offset = this.state.offset;
        app.canvas.canvas.getContext("2d").setTransform(this.state.transform);
    }

    updateView(bounds) {
        const scale = window.devicePixelRatio || 1;
        app.canvas.ds.scale = 1;
        app.canvas.canvas.width = (bounds[2] - bounds[0]) * scale;
        app.canvas.canvas.height = (bounds[3] - bounds[1]) * scale;
        app.canvas.ds.offset = [-bounds[0], -bounds[1]];
        app.canvas.canvas.getContext("2d").setTransform(scale, 0, 0, scale, 0, 0);
    }

    n2b(n) {
        return new Uint8Array([(n >> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
    }

    joinArrayBuffer(...bufs) {
        const result = new Uint8Array(bufs.reduce((s, b) => s + b.byteLength, 0));
        bufs.reduce((offset, buf) => { result.set(buf, offset); return offset + buf.byteLength; }, 0);
        return result;
    }

    crc32(data) {
        const table = PngExporter._crcTable || (PngExporter._crcTable = (() => {
            const t = [];
            for (let n = 0; n < 256; n++) {
                let c = n;
                for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
                t[n] = c;
            }
            return t;
        })());
        let crc = 0 ^ -1;
        for (let i = 0; i < data.byteLength; i++) {
            crc = (crc >>> 8) ^ table[(crc ^ data[i]) & 0xff];
        }
        return (crc ^ -1) >>> 0;
    }

    async getBlob(workflow) {
        return new Promise((resolve) => {
            const canvasEl = app.canvasEl || app.canvas.canvas;
            canvasEl.toBlob(async (blob) => {
                if (workflow) {
                    const buffer = await blob.arrayBuffer();
                    const typedArr = new Uint8Array(buffer);
                    const view = new DataView(buffer);
                    const data = new TextEncoder().encode(`tEXtworkflow\0${workflow}`);
                    const chunk = this.joinArrayBuffer(this.n2b(data.byteLength - 4), data, this.n2b(this.crc32(data)));
                    const sz = view.getUint32(8) + 20;
                    const result = this.joinArrayBuffer(typedArr.subarray(0, sz), chunk, typedArr.subarray(sz));
                    blob = new Blob([result], { type: "image/png" });
                }
                resolve(blob);
            });
        });
    }

    async export() {
        this.saveState();
        this.updateView(this.getBounds());
        app.canvas.draw(true, true);

        const workflow = JSON.stringify(app.graph.serialize());
        const blob = await this.getBlob(workflow);

        this.restoreState();
        app.canvas.draw(true, true);
        return blob;
    }
}

async function exportPng() {
    try {
        const exporter = new PngExporter();
        const blob = await exporter.export();
        if (!blob) {
            toast("PNG export failed", "error");
            return null;
        }
        return blob;
    } catch (e) {
        console.error(`[${EXTENSION_NAME}] Export PNG error:`, e);
        toast("Export PNG failed: " + e.message, "error");
        return null;
    }
}

// ─── ZIP packer (minimal, no library needed) ─────────────

function createZip(files) {
    // Minimal ZIP implementation for bundling api.json + workflow.png
    const localHeaders = [];
    const centralHeaders = [];
    let offset = 0;

    for (const file of files) {
        const nameBytes = new TextEncoder().encode(file.name);
        const data = new Uint8Array(file.data);

        // Local file header
        const local = new ArrayBuffer(30 + nameBytes.length + data.length);
        const lv = new DataView(local);
        const lu = new Uint8Array(local);
        lv.setUint32(0, 0x04034b50, true);  // signature
        lv.setUint16(4, 20, true);           // version needed
        lv.setUint16(6, 0, true);            // flags
        lv.setUint16(8, 0, true);            // compression (store)
        lv.setUint16(10, 0, true);           // mod time
        lv.setUint16(12, 0, true);           // mod date
        lv.setUint32(14, crc32buf(data), true); // crc32
        lv.setUint32(18, data.length, true); // compressed size
        lv.setUint32(22, data.length, true); // uncompressed size
        lv.setUint16(26, nameBytes.length, true); // name length
        lv.setUint16(28, 0, true);           // extra length
        lu.set(nameBytes, 30);
        lu.set(data, 30 + nameBytes.length);
        localHeaders.push(lu);

        // Central directory header
        const central = new ArrayBuffer(46 + nameBytes.length);
        const cv = new DataView(central);
        const cu = new Uint8Array(central);
        cv.setUint32(0, 0x02014b50, true);  // signature
        cv.setUint16(4, 20, true);           // version made by
        cv.setUint16(6, 20, true);           // version needed
        cv.setUint16(8, 0, true);            // flags
        cv.setUint16(10, 0, true);           // compression
        cv.setUint16(12, 0, true);           // mod time
        cv.setUint16(14, 0, true);           // mod date
        cv.setUint32(16, crc32buf(data), true);
        cv.setUint32(20, data.length, true);
        cv.setUint32(24, data.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);           // extra length
        cv.setUint16(32, 0, true);           // comment length
        cv.setUint16(34, 0, true);           // disk start
        cv.setUint16(36, 0, true);           // internal attrs
        cv.setUint32(38, 0, true);           // external attrs
        cv.setUint32(42, offset, true);      // local header offset
        cu.set(nameBytes, 46);
        centralHeaders.push(cu);

        offset += local.byteLength;
    }

    const centralSize = centralHeaders.reduce((s, c) => s + c.length, 0);

    // End of central directory
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...localHeaders, ...centralHeaders, new Uint8Array(eocd)], { type: "application/zip" });
}

function crc32buf(buf) {
    const table = PngExporter._crcTable || (() => {
        const t = [];
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            t[n] = c;
        }
        PngExporter._crcTable = t;
        return t;
    })();
    let crc = 0 ^ -1;
    for (let i = 0; i < buf.length; i++) {
        crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
    }
    return (crc ^ -1) >>> 0;
}

// ─── Button actions ──────────────────────────────────────

let busy = false;

async function onExportApi() {
    if (busy) return;
    busy = true;
    setBusy(true);
    try {
        const result = await exportApiJson();
        if (result) {
            const name = getWorkflowName();
            downloadBlob(result.blob, `${name}.json`);
            toast(`Exported ${name}.json`);
        }
    } finally {
        busy = false;
        setBusy(false);
    }
}

async function onExportPng() {
    if (busy) return;
    busy = true;
    setBusy(true);
    try {
        const blob = await exportPng();
        if (blob) {
            const name = getWorkflowName();
            downloadBlob(blob, `${name}.png`);
            toast(`Exported ${name}.png`);
        }
    } finally {
        busy = false;
        setBusy(false);
    }
}

async function onExportBoth() {
    if (busy) return;
    busy = true;
    setBusy(true);
    try {
        const name = getWorkflowName();
        const [apiResult, pngBlob] = await Promise.all([exportApiJson(), exportPng()]);
        if (!apiResult && !pngBlob) {
            toast("Export failed", "error");
            return;
        }
        const files = [];
        if (apiResult) {
            files.push({ name: `${name}/${name}.json`, data: await apiResult.blob.arrayBuffer() });
        }
        if (pngBlob) {
            files.push({ name: `${name}/${name}.png`, data: await pngBlob.arrayBuffer() });
        }
        const zip = createZip(files);
        downloadBlob(zip, `${name}.zip`);
        toast(`Exported ${name}.zip`);
    } finally {
        busy = false;
        setBusy(false);
    }
}

// ─── UI panel ────────────────────────────────────────────

let buttons = [];

function setBusy(v) {
    buttons.forEach(b => b.disabled = v);
}

function createPanel() {
    const panel = document.createElement("div");
    panel.id = "export-helper-panel";

    // Title row (click to collapse/expand)
    const titleRow = document.createElement("div");
    titleRow.className = "ehp-title";
    titleRow.innerHTML = `<span class="arrow">▼</span> Export Helper`;
    titleRow.onclick = () => panel.classList.toggle("collapsed");
    panel.appendChild(titleRow);

    // Button container
    const btnRow = document.createElement("div");
    btnRow.className = "ehp-btn-row";

    const btnDefs = [
        { cls: "api",  icon: "{ }",  label: "Export API",       action: onExportApi },
        { cls: "png",  icon: "🖼",   label: "Export PNG",       action: onExportPng },
        { cls: "both", icon: "📦",   label: "Export API + PNG", action: onExportBoth },
    ];

    for (const def of btnDefs) {
        const btn = document.createElement("button");
        btn.className = `ehp-btn ${def.cls}`;
        btn.innerHTML = `<span class="icon">${def.icon}</span><span class="label">${def.label}</span>`;
        btn.onclick = def.action;
        btnRow.appendChild(btn);
        buttons.push(btn);
    }

    panel.appendChild(btnRow);
    return panel;
}

// ─── Extension registration ─────────────────────────────

app.registerExtension({
    name: EXTENSION_NAME,

    init() {
        const style = document.createElement("style");
        style.textContent = CSS;
        document.head.appendChild(style);
    },

    async setup() {
        // Insert floating panel into the page
        const panel = createPanel();
        document.body.appendChild(panel);

        // Also try to add buttons into Manager-style menu bar
        try {
            const { ComfyButton } = await import("../../scripts/ui/components/button.js");
            const { ComfyButtonGroup } = await import("../../scripts/ui/components/buttonGroup.js");

            const group = new ComfyButtonGroup(
                new ComfyButton({
                    icon: "file-export",
                    action: onExportApi,
                    tooltip: "Export API JSON (with LoadImage placeholders)",
                    content: "API",
                    classList: "comfyui-button comfyui-menu-mobile-collapse",
                }).element,
                new ComfyButton({
                    icon: "image",
                    action: onExportPng,
                    tooltip: "Export workflow PNG image",
                    content: "PNG",
                    classList: "comfyui-button comfyui-menu-mobile-collapse",
                }).element,
                new ComfyButton({
                    icon: "package-variant-closed",
                    action: onExportBoth,
                    tooltip: "Export API + PNG as ZIP",
                    content: "ZIP",
                    classList: "comfyui-button comfyui-menu-mobile-collapse",
                }).element
            );

            app.menu?.settingsGroup.element.before(group.element);
        } catch (e) {
            // New-style menu not available; floating panel is sufficient
            console.log(`[${EXTENSION_NAME}] Menu bar buttons unavailable, using floating panel only`);
        }

        console.log(`[${EXTENSION_NAME}] Ready`);
    },
});
