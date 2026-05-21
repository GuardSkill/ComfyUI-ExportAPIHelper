import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const EXTENSION_NAME = "ExportAPIHelper";
const CSS = `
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
    // Try newer ComfyUI workflowManager API first
    try {
        const wfName = app.workflowManager?.activeWorkflow?.name;
        if (wfName) {
            return wfName.replace(/\.(json|png|svg)$/i, "").replace(/[<>:"/\\|?*]/g, "").trim() || "workflow";
        }
    } catch (_) {}

    // Fall back to parsing document.title
    const title = document.title || "";
    const match = title.match(/^(.+?)\s*[-–|]\s*ComfyUI\s*$/);
    let name = match ? match[1] : "";

    name = name.replace(/^[\s*]+/, "")
               .replace(/^\[.*?\]\s*/g, "")
               .trim();
    name = name.replace(/\.(json|png|svg)$/i, "");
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

// ─── Export: Workflow JSON (non-API, no LoadImage replacement) ────────────

async function exportWorkflowJson() {
    try {
        const result = await app.graphToPrompt();
        if (!result || !result.workflow) {
            toast("No workflow to export", "error");
            return null;
        }
        const jsonStr = JSON.stringify(result.workflow, null, 2);
        return { json: jsonStr, blob: new Blob([jsonStr], { type: "application/json" }) };
    } catch (e) {
        console.error(`[${EXTENSION_NAME}] Export workflow error:`, e);
        toast("Export workflow failed: " + e.message, "error");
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
//
// Uses two mechanisms for maximum tool compatibility:
//   1. General Purpose Bit Flag bit 11 (0x0800) — standard UTF-8 declaration
//   2. Info-ZIP Unicode Path Extra Field (tag 0x7075) — recognized by 7-zip,
//      WinRAR, Windows 11 Explorer, macOS, Python zipfile, etc.
//
// Without 0x7075, many tools (especially older Windows Explorer) silently
// ignore 0x0800 and decode the filename bytes using the system code page
// (GBK on Chinese Windows), producing garbled names.

function buildUnicodeExtraField(nameBytes) {
    // tag 0x7075 layout:
    //   [0..1]  tag     = 0x7075  (LE uint16)
    //   [2..3]  size    = 1+4+N   (LE uint16)  — bytes that follow
    //   [4]     version = 1
    //   [5..8]  nameCRC = CRC32 of nameBytes (LE uint32)
    //   [9..]   utf8Name = same nameBytes
    const payloadSize = 1 + 4 + nameBytes.length;
    const buf = new ArrayBuffer(4 + payloadSize);
    const dv  = new DataView(buf);
    const u8  = new Uint8Array(buf);
    dv.setUint16(0, 0x7075, true);          // tag
    dv.setUint16(2, payloadSize, true);     // data size
    u8[4] = 1;                              // version
    dv.setUint32(5, crc32buf(nameBytes), true); // CRC32 of original name
    u8.set(nameBytes, 9);                   // UTF-8 filename
    return u8;
}

function createZip(files) {
    const localParts   = [];   // Uint8Array pieces for local entries
    const centralParts = [];   // Uint8Array pieces for central directory
    let offset = 0;

    for (const file of files) {
        const nameBytes  = new TextEncoder().encode(file.name);
        const data       = new Uint8Array(file.data);
        const dataCRC    = crc32buf(data);
        const extraField = buildUnicodeExtraField(nameBytes);
        const extraLen   = extraField.length;

        // ── Local file header (30 + name + extra + data) ──────────────
        const localSize = 30 + nameBytes.length + extraLen + data.length;
        const local = new ArrayBuffer(localSize);
        const lv = new DataView(local);
        const lu = new Uint8Array(local);

        lv.setUint32(0,  0x04034b50, true); // PK\x03\x04 signature
        lv.setUint16(4,  20,         true); // version needed: 2.0
        lv.setUint16(6,  0x0800,     true); // flags: UTF-8 (bit 11)
        lv.setUint16(8,  0,          true); // compression: STORE
        lv.setUint16(10, 0,          true); // mod time
        lv.setUint16(12, 0,          true); // mod date
        lv.setUint32(14, dataCRC,    true); // CRC-32
        lv.setUint32(18, data.length,true); // compressed size
        lv.setUint32(22, data.length,true); // uncompressed size
        lv.setUint16(26, nameBytes.length, true); // filename length
        lv.setUint16(28, extraLen,   true); // extra field length
        lu.set(nameBytes, 30);
        lu.set(extraField, 30 + nameBytes.length);
        lu.set(data,       30 + nameBytes.length + extraLen);
        localParts.push(lu);

        // ── Central directory header (46 + name + extra) ──────────────
        const central = new ArrayBuffer(46 + nameBytes.length + extraLen);
        const cv = new DataView(central);
        const cu = new Uint8Array(central);

        cv.setUint32(0,  0x02014b50, true); // PK\x01\x02 signature
        cv.setUint16(4,  20,         true); // version made by
        cv.setUint16(6,  20,         true); // version needed
        cv.setUint16(8,  0x0800,     true); // flags: UTF-8 (bit 11)
        cv.setUint16(10, 0,          true); // compression: STORE
        cv.setUint16(12, 0,          true); // mod time
        cv.setUint16(14, 0,          true); // mod date
        cv.setUint32(16, dataCRC,    true); // CRC-32
        cv.setUint32(20, data.length,true); // compressed size
        cv.setUint32(24, data.length,true); // uncompressed size
        cv.setUint16(28, nameBytes.length, true); // filename length
        cv.setUint16(30, extraLen,   true); // extra field length
        cv.setUint16(32, 0,          true); // comment length
        cv.setUint16(34, 0,          true); // disk number start
        cv.setUint16(36, 0,          true); // internal attributes
        cv.setUint32(38, 0,          true); // external attributes
        cv.setUint32(42, offset,     true); // local header offset
        cu.set(nameBytes, 46);
        cu.set(extraField, 46 + nameBytes.length);
        centralParts.push(cu);

        offset += localSize;
    }

    // ── End of central directory ───────────────────────────────────────
    const centralSize = centralParts.reduce((s, c) => s + c.length, 0);
    const eocd = new ArrayBuffer(22);
    const ev   = new DataView(eocd);
    ev.setUint32(0,  0x06054b50,       true); // PK\x05\x06
    ev.setUint16(4,  0,                true); // disk number
    ev.setUint16(6,  0,                true); // disk with central dir
    ev.setUint16(8,  files.length,     true); // entries on this disk
    ev.setUint16(10, files.length,     true); // total entries
    ev.setUint32(12, centralSize,      true); // central dir size
    ev.setUint32(16, offset,           true); // central dir offset
    ev.setUint16(20, 0,                true); // comment length

    return new Blob(
        [...localParts, ...centralParts, new Uint8Array(eocd)],
        { type: "application/zip" }
    );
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
    try {
        const result = await exportApiJson();
        if (result) {
            const name = getWorkflowName();
            downloadBlob(result.blob, `${name}.json`);
            toast(`Exported ${name}.json`);
        }
    } finally {
        busy = false;
    }
}

async function onExportPng() {
    if (busy) return;
    busy = true;
    try {
        const blob = await exportPng();
        if (blob) {
            const name = getWorkflowName();
            downloadBlob(blob, `${name}.png`);
            toast(`Exported ${name}.png`);
        }
    } finally {
        busy = false;
    }
}

async function onExportBoth() {
    if (busy) return;
    busy = true;
    try {
        const name = getWorkflowName();
        const [workflowResult, apiResult] = await Promise.all([exportWorkflowJson(), exportApiJson()]);
        if (!workflowResult && !apiResult) {
            toast("Export failed", "error");
            return;
        }
        const files = [];
        if (workflowResult) {
            files.push({ name: `${name}.json`, data: await workflowResult.blob.arrayBuffer() });
        }
        if (apiResult) {
            files.push({ name: `${name}_api.json`, data: await apiResult.blob.arrayBuffer() });
        }
        const zip = createZip(files);
        downloadBlob(zip, `${name}.zip`);
        toast(`Exported ${name}.zip`);
    } finally {
        busy = false;
    }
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
        // Add buttons into menu bar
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
                    tooltip: "Export workflow JSON + API JSON as ZIP",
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
