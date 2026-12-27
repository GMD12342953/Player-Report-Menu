import { world, system, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { ActionFormData, MessageFormData, ModalFormData } from "@minecraft/server-ui";

const REPORTS_KEY = "ft:reports_data";
const COUNTER_KEY = "ft:report_counter";
const COOLDOWN_KEY = "ft:report_cooldown";
const TIMEZONE_KEY = "ft:timezone_offset";

let reports = [];
let reportCounter = 0;
let cooldowns = new Map();
let timezoneOffset = 7;

const REASONS = ["hack", "exploit", "spam", "ads", "impersonation", "skin", "other"];

const KICK_PREFIX = "§cKicked: ";
const KICK_TEXT = {
    hack: "Hacking/cheating", exploit: "Bug abuse", spam: "Spam/offensive language",
    ads: "Advertising", impersonation: "Impersonation", skin: "Inappropriate skin",
    other: "Inappropriate behavior"
};

const toRaw = v => (typeof v === "object" ? v : { text: String(v) });
const C = (...parts) => ({ rawtext: parts.map(toRaw) });
const F = title => C("report_f:", title);
const T = (key, ...args) => args.length
    ? { translate: `ft:report.${key}`, with: { rawtext: args.map(toRaw) } }
    : { translate: `ft:report.${key}` };
const TL = (key, lines, ...args) => {
    const parts = [];
    for (let i = 1; i <= lines; i++) {
        if (i > 1) parts.push("\n");
        parts.push(T(i === 1 ? key : `${key}_${i}`, ...args));
    }
    return C(...parts);
};
const reasonMsg = r => (REASONS.includes(r) ? T(`report_reason_${r}`) : { text: r }); // dữ liệu cũ giữ nguyên chữ
const reasonList = (report, sep = ", ") => {
    const parts = [];
    report.reasons.forEach((r, i) => {
        if (i) parts.push(sep);
        parts.push(reasonMsg(r));
        if (r === "other" && report.otherDesc) parts.push(`: ${report.otherDesc}`);
    });
    return C(...parts);
};
const nameMsg = name => (name === "Anonymous" ? T("anonymous") : { text: name });

function send(player, message, sound = "random.orb") {
    player.sendMessage(message);
    player.playSound(sound);
}
function actionbar(player, message, sound = "random.orb") {
    player.onScreenDisplay.setActionBar(message);
    player.playSound(sound);
}
function kick(player, targetName, reason) {
    const clean = String(reason).replace(/[\r\n"]/g, " ");
    try {
        return player.runCommand(`kick "${targetName}" ${clean}`).successCount > 0;
    } catch (e) {
        return false;
    }
}
const kickReason = report => KICK_PREFIX + report.reasons.map(r => KICK_TEXT[r] ?? r).join(", ");

world.afterEvents.playerSpawn.subscribe(({ initialSpawn }) => {
    if (initialSpawn && world.getPlayers().length == 1) system.runTimeout(() => world.sendMessage(T("welcome")), 62);
});

// ============================================================
// TIMEZONE
// ============================================================
const offsetText = (o = timezoneOffset) => `${o >= 0 ? "+" : ""}${o}`;

function formatTime(timestamp) {
    const d = new Date(timestamp + timezoneOffset * 3600000);
    const p = n => String(n).padStart(2, "0");
    return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ` +
        `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} (UTC${offsetText()})`;
}

function loadTimezone() {
    try {
        const saved = world.getDynamicProperty(TIMEZONE_KEY);
        timezoneOffset = saved !== undefined && !isNaN(Number(saved)) ? Number(saved) : 7;
    } catch (e) {
        timezoneOffset = 7;
    }
}

function setting_form(player) {
    const form = new ActionFormData();
    form.title(F(T("timezone_title")));
    form.body(TL("timezone_body", 4, `UTC${offsetText()}`, offsetText()));
    form.button(T("timezone_change"), "textures/items/compass_item");
    form.button(T("timezone_about"), "textures/items/book_normal");
    form.button(T("timezone_back"), "textures/blocks/barrier");
    form.show(player).then(res => {
        if (res.canceled) return;
        if (res.selection === 0) change_timezone_form(player);
        else if (res.selection === 1) timezone_about_form(player);
        else admin_form(player);
    });
}

function change_timezone_form(player) {
    const offsets = Array.from({ length: 25 }, (_, i) => i - 12);
    const form = new ActionFormData();
    form.title(F(T("timezone_change_title")));
    form.body(T("timezone_select"));
    for (const o of offsets) {
        const name = `UTC${offsetText(o)}`;
        form.button(o === timezoneOffset ? C(`§a✓ ${name} §7(`, T("timezone_current"), ")") : name,
            "textures/items/clock_item");
    }
    form.button(T("timezone_back"), "textures/blocks/barrier");
    form.show(player).then(res => {
        if (res.canceled) return;
        if (res.selection < offsets.length) {
            timezoneOffset = offsets[res.selection];
            world.setDynamicProperty(TIMEZONE_KEY, timezoneOffset);
            send(player, T("msg_timezone_changed", `UTC${offsetText()}`));
        }
        setting_form(player);
    });
}

function timezone_about_form(player) {
    const form = new ActionFormData();
    form.title(F(T("timezone_about_title")));
    form.body(TL("timezone_about_body", 7, `UTC${offsetText()}`, offsetText()));
    form.button(T("timezone_back"), "textures/blocks/barrier");
    form.show(player).then(res => {
        if (!res.canceled) setting_form(player);
    });
}

// ============================================================
// COMMANDS
// ============================================================
system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    const register = (name, descKey, formTag, adminOnly) => {
        customCommandRegistry.registerCommand({
            name,
            description: `ft:report.${descKey}`,
            permissionLevel: CommandPermissionLevel.Any
        }, origin => {
            const p = origin?.sourceEntity;
            if (!p) return { status: CustomCommandStatus.Failure };
            if (adminOnly && !p.hasTag("admin")) {
                system.run(() => send(p, T("msg_admin_tag_needed"), "random.break"));
                return { status: CustomCommandStatus.Failure };
            }
            system.run(() => {
                p.addTag(formTag);
                p.playSound("random.orb");
            });
            return { status: CustomCommandStatus.Success };
        });
    };
    register("ft:report", "cmd_report", "ft:TypeNameForm", false);
    register("ft:admin", "cmd_admin", "ft:admin_form", true);
    register("ft:report_reset", "cmd_reset", "ft:ResetReportData", true);
});

// ============================================================
// ADMIN FORMS
// ============================================================
function admin_form(player) {
    const form = new ActionFormData();
    form.title(F(T("admin_title")));
    form.button(T("admin_kick"), "textures/blocks/barrier");
    form.button(T("admin_track"), "textures/items/ender_pearl");
    form.button(T("admin_reports"), "textures/ui/chat_send");
    form.button(T("admin_settings"), "textures/ui/settings_glyph_color_2x");
    form.button(T("admin_betakill"), "textures/items/diamond_sword");
    const tags = ["ft:kick_player", "ft:track_player", "ft:OpenAdminReports", "ft:setting_form", "ft:betakill"];
    form.show(player).then(r => {
        if (!r.canceled) player.addTag(tags[r.selection]);
    });
}

const otherPlayers = player => world.getAllPlayers().filter(p => !p.hasTag("admin") && p.id !== player.id);

function kick_player(player) {
    const list = otherPlayers(player);
    if (!list.length) return send(player, T("kick_no_players"), "random.break");
    const form = new ModalFormData();
    form.title(F(T("kick_title")));
    form.dropdown(T("kick_select"), list.map(p => p.name));
    form.textField(T("kick_reason"), T("kick_reason_placeholder"));
    form.show(player).then(res => {
        if (res.canceled) return;
        const target = list[res.formValues[0]];
        const ok = kick(player, target.name, res.formValues[1] ?? "");
        send(player, T(ok ? "msg_kicked_player" : "msg_cannot_kick", target.name));
    });
}

function track_player(player) {
    const list = otherPlayers(player);
    if (!list.length) return send(player, T("track_no_players"), "random.break");
    const form = new ModalFormData();
    form.title(F(T("track_title")));
    form.dropdown(T("track_select"), list.map(p => p.name));
    form.show(player).then(res => {
        if (res.canceled) return;
        player.runCommand(`tp @s "${list[res.formValues[0]].name}"`);
        player.runCommand("gamemode spectator @s");
    });
}

// ============================================================
// DATA
// ============================================================
function loadData() {
    try {
        const json = world.getDynamicProperty(REPORTS_KEY);
        reports = typeof json === "string" ? JSON.parse(json) : [];
        const counter = world.getDynamicProperty(COUNTER_KEY);
        reportCounter = counter ? Number(counter) : reports.reduce((m, r) => Math.max(m, r.id), 0);
        const cd = world.getDynamicProperty(COOLDOWN_KEY);
        if (typeof cd === "string") {
            for (const [id, time] of Object.entries(JSON.parse(cd))) {
                if (Date.now() - time < 120000) cooldowns.set(id, time);
            }
        }
    } catch (e) {
        reports = [];
        reportCounter = 0;
        console.warn(`[REPORT] loadData: ${e}`);
    }
}

function saveData() {
    try {
        world.setDynamicProperty(REPORTS_KEY, JSON.stringify(reports));
        world.setDynamicProperty(COUNTER_KEY, reportCounter);
        world.setDynamicProperty(COOLDOWN_KEY, JSON.stringify(Object.fromEntries(cooldowns)));
    } catch (e) {
        console.warn(`[REPORT] saveData: ${e}`);
    }
}

function saveReport(reporter, data) {
    const report = {
        id: ++reportCounter,
        reporter: reporter.name,
        reporterId: reporter.id,
        ...data,
        timestamp: Date.now(),
        resolved: false,
        resolvedBy: null,
        resolvedAt: null
    };
    reports.push(report);
    saveData();
    notifyAdmins(report);
}

function updateReport(id, updates) {
    const i = reports.findIndex(r => r.id === id);
    if (i === -1) return;
    reports[i] = { ...reports[i], ...updates };
    saveData();
}

function notifyAdmins(report) {
    for (const player of world.getPlayers()) {
        if (!player.hasTag("admin") && !player.hasTag("mod")) continue;
        player.sendMessage(T("admin_notification_title"));
        player.sendMessage(T("admin_notification_header"));
        player.sendMessage(T("admin_notification_reporter", report.reporter));
        player.sendMessage(T("admin_notification_reported", nameMsg(report.reportedPlayer)));
        player.sendMessage(T("admin_notification_severity", report.severity));
        player.sendMessage(T("admin_notification_time", formatTime(report.timestamp)));
        player.sendMessage(T("admin_notification_reasons", reasonList(report)));
        send(player, T("admin_notification_action"));
    }
}

// ============================================================
// REPORT FORMS
// ============================================================
function checkCooldown(player) {
    const left = 45000 - (Date.now() - (cooldowns.get(player.id) ?? 0));
    if (left > 0) {
        actionbar(player, T("msg_cooldown_seconds", Math.ceil(left / 1000)), "random.break");
        return false;
    }
    cooldowns.set(player.id, Date.now());
    return true;
}

function TypeNameForm(player) {
    if (!checkCooldown(player)) return;
    const list = [null, ...world.getAllPlayers()];
    const form = new ModalFormData();
    form.title(F(T("report_title")));
    form.dropdown(T("report_player_select"), list.map(p => p ? p.name : C("§c? ", T("forgot_name_option"))));
    form.divider();
    for (const r of REASONS) form.toggle(T(`report_reason_${r}`), { defaultValue: false });
    form.divider();
    form.textField(T("report_description_label"), T("report_description_placeholder"));
    form.divider();
    form.slider(T("report_severity_label"), 1, 10, { defaultValue: 1 });
    form.divider();
    form.submitButton(T("report_submit"));

    form.show(player).then(res => {
        if (res.canceled) return;
        const v = res.formValues;
        const target = list[v[0]];
        if (target === null) return ForgotNameForm(player);
        if (target.id === player.id) return actionbar(player, T("msg_cannot_report_self"), "random.break");

        const reasons = REASONS.filter((_, i) => v[2 + i]);
        const otherDesc = (v[10] ?? "").trim();
        const other = reasons.includes("other");
        if (!other && otherDesc) return actionbar(player, T("msg_enable_other"));
        if (other && !otherDesc) return actionbar(player, T("msg_enter_description"));
        if (!reasons.length) return actionbar(player, T("msg_select_reason"));

        const name = target.name;
        saveReport(player, { reportedPlayer: name, reasons, otherDesc, severity: v[12] });
        send(player, T("msg_report_submitted", name));

        player.runCommand("scoreboard objectives add playreport dummy");
        player.runCommand(`scoreboard players add "${name}" playreport 1`);
        const score = world.scoreboard.getObjective("playreport")?.getScore(target);
        if (score >= 10 && kick(player, name, kickReason({ reasons }))) {
            player.runCommand(`scoreboard players reset "${name}" playreport`);
        }
    });
}

function ForgotNameForm(player) {
    const form = new ModalFormData();
    form.title(F(T("forgot_title")));
    form.textField(T("forgot_desc_label"), T("forgot_desc_placeholder"));
    form.divider();
    form.toggle(T("forgot_cape"), { defaultValue: false });
    form.toggle(T("forgot_animated"), { defaultValue: false });
    form.divider();
    form.textField(T("forgot_location_label"), T("forgot_location_placeholder"));
    form.divider();
    for (const r of REASONS) form.toggle(T(`report_reason_${r}`), { defaultValue: false });
    form.divider();
    form.textField(T("report_description_label"), T("report_description_placeholder"));
    form.slider(T("report_severity_label"), 1, 10, { defaultValue: 1 });
    form.submitButton(T("report_submit"));

    form.show(player).then(res => {
        if (res.canceled) return;
        const v = res.formValues;
        const desc = (v[0] ?? "").trim();
        const where = (v[5] ?? "").trim();
        const reasons = REASONS.filter((_, i) => v[7 + i]);
        const otherDesc = (v[15] ?? "").trim();
        const other = reasons.includes("other");

        if (!desc) return actionbar(player, T("msg_describe_player"));
        if (!where) return actionbar(player, T("msg_enter_location"));
        if (!other && otherDesc) return actionbar(player, T("msg_enable_other"));
        if (other && !otherDesc) return actionbar(player, T("msg_enter_description"));
        if (!reasons.length) return actionbar(player, T("msg_select_reason"));

        saveReport(player, {
            reportedPlayer: "Anonymous", reasons, otherDesc, severity: v[16],
            anon: { desc, where, cape: v[2], animated: v[3] }
        });
        send(player, T("msg_anonymous_submitted"));
    });
}

// ============================================================
// ADMIN REPORT MANAGEMENT
// ============================================================
const reportButton = (form, r) => form.button(
    C(r.resolved ? "§a✓ " : "§c● ", nameMsg(r.reportedPlayer)), "textures/blocks/bell_side");

function AdminReportForm(player) {
    if (!player.hasTag("admin") && !player.hasTag("mod")) return send(player, T("msg_no_permission"), "random.break");
    loadData();
    if (!reports.length) return send(player, T("msg_no_reports"));

    const pending = reports.filter(r => !r.resolved);
    const form = new ActionFormData();
    form.title(F(T("manage_title")));
    form.body(TL("manage_body", 2, pending.length, reports.length));
    pending.forEach(r => reportButton(form, r));
    form.button(T("manage_view_all"), "textures/items/book_normal");
    form.button(T("manage_exit"), "textures/blocks/barrier");
    form.show(player).then(res => {
        if (res.canceled) return;
        if (res.selection < pending.length) ViewReportDetails(player, pending[res.selection]);
        else if (res.selection === pending.length) ViewAllReportsForm(player);
    });
}

function ViewReportDetails(player, report) {
    const line = (key, value) => ["\n§e", T(key), ": §f", value];
    const body = [
        "§f────────────────",
        ...line("details_reporter", report.reporter),
        ...line("details_reported", nameMsg(report.reportedPlayer)),
        ...line("details_time", formatTime(report.timestamp)),
        ...line("details_severity", `${report.severity}/10`),
        ...line("details_reasons", C("\n §f", reasonList(report, ",\n ")))
    ];
    if (report.anon) {
        body.push(...line("details_description", report.anon.desc), ...line("details_location", report.anon.where));
        if (report.anon.cape) body.push("\n§e", T("details_cape"));
        if (report.anon.animated) body.push("\n§e", T("details_animated"));
    } else if (report.reportedPlayer === "Anonymous" && report.description) {
        body.push(`\n§f${report.description}`);
    }
    body.push("\n§f────────────────",
        ...line("details_status", C(report.resolved ? "§a" : "§c",
            T(report.resolved ? "details_resolved" : "details_pending"))));
    if (report.resolved && report.resolvedAt) {
        body.push(...line("details_resolved_by", report.resolvedBy),
            ...line("details_resolved_at", formatTime(report.resolvedAt)));
    }

    const form = new ActionFormData();
    form.title(F(T("details_title", report.id)));
    form.body(C(...body));
    if (!report.resolved) {
        form.button(C("§a", T("details_action_resolve")), "textures/items/emerald");
        form.button(C("§c", T("details_action_kick")), "textures/items/iron_axe");
        form.button(C("§d", T("details_action_delete")), "textures/items/bucket_lava");
    }
    form.button(C("§7", T("details_back")), "textures/blocks/barrier");

    form.show(player).then(res => {
        if (res.canceled) return admin_form(player);
        if (report.resolved || res.selection === 3) return AdminReportForm(player);
        const done = { resolved: true, resolvedBy: player.name, resolvedAt: Date.now() };
        if (res.selection === 0) {
            updateReport(report.id, done);
            send(player, T("msg_marked_resolved", report.id));
            AdminReportForm(player);
        } else if (res.selection === 1) {
            if (kick(player, report.reportedPlayer, kickReason(report))) {
                updateReport(report.id, { ...done, actionTaken: "kick" });
                send(player, T("msg_kicked_player", report.reportedPlayer));
            } else {
                send(player, T("msg_cannot_kick", nameMsg(report.reportedPlayer)), "random.break");
            }
        } else {
            DeleteReportConfirmation(player, report);
        }
    });
}

function DeleteReportConfirmation(player, report) {
    const form = new MessageFormData();
    form.title(T("delete_confirm_title", report.id));
    form.body(TL("delete_confirm_body", 6, nameMsg(report.reportedPlayer), reasonList(report)));
    form.button1(T("delete_confirm_yes"));
    form.button2(T("delete_confirm_no"));
    form.show(player).then(res => {
        if (res.canceled) return;
        if (res.selection !== 0) return ViewReportDetails(player, report);
        const i = reports.findIndex(r => r.id === report.id);
        if (i !== -1) {
            reports.splice(i, 1);
            saveData();
            send(player, T("msg_deleted_report", report.id));
        }
        AdminReportForm(player);
    });
}

function ViewAllReportsForm(player) {
    const form = new ActionFormData();
    form.title(F(T("viewall_title")));
    form.body(TL("viewall_body", 2, reports.length));
    form.button(T("viewall_pending"), "textures/items/clock_item");
    form.button(T("viewall_resolved"), "textures/items/emerald");
    form.button(T("viewall_by_player"), "textures/items/name_tag");
    form.button(T("viewall_back"), "textures/blocks/barrier");
    form.show(player).then(res => {
        if (res.canceled) return;
        if (res.selection === 2) return ShowPlayersReportList(player);
        if (res.selection === 3) return AdminReportForm(player);
        const resolved = res.selection === 1;
        const list = reports.filter(r => r.resolved === resolved);
        if (list.length) return DisplayReportsList(player, list, T(resolved ? "viewall_resolved" : "viewall_pending"));
        send(player, T(resolved ? "msg_no_resolved" : "msg_no_pending"));
        AdminReportForm(player);
    });
}

function DisplayReportsList(player, list, label) {
    const form = new ActionFormData();
    form.title(F(C(label, " - ", T("viewall_title"))));
    form.body(TL("viewall_body", 2, list.length));
    list.forEach(r => reportButton(form, r));
    form.button(T("viewall_back"), "textures/blocks/barrier");
    form.show(player).then(res => {
        if (res.canceled) return;
        if (res.selection === list.length) ViewAllReportsForm(player);
        else ViewReportDetails(player, list[res.selection]);
    });
}

function ShowPlayersReportList(player) {
    const stats = new Map();
    for (const r of reports) {
        const s = stats.get(r.reportedPlayer) ?? { name: r.reportedPlayer, total: 0, pending: 0 };
        s.total++;
        if (!r.resolved) s.pending++;
        stats.set(r.reportedPlayer, s);
    }
    const list = [...stats.values()];
    if (!list.length) {
        send(player, T("msg_no_reports"));
        return AdminReportForm(player);
    }
    const form = new ActionFormData();
    form.title(F(T("playerlist_title")));
    form.body(TL("playerlist_body", 2, list.length));
    list.forEach(s => form.button(C(nameMsg(s.name), "\n", T("playerlist_item", s.total, s.pending)),
        "textures/blocks/bell_side"));
    form.button(T("viewall_back"), "textures/blocks/barrier");
    form.show(player).then(res => {
        if (res.canceled) return;
        if (res.selection === list.length) return ViewAllReportsForm(player);
        const { name } = list[res.selection];
        DisplayReportsList(player, reports.filter(r => r.reportedPlayer === name), nameMsg(name));
    });
}

// ============================================================
// RESET / BETAKILL
// ============================================================
function resetAllData() {
    reports = [];
    reportCounter = 0;
    cooldowns.clear();
    saveData();
}

function betakill(player) {
    const list = world.getAllPlayers();
    const form = new ModalFormData();
    form.title(F(T("admin_betakill")));
    form.dropdown(T("betakill_choose"), list.map(p => p.name));
    form.submitButton(T("betakill_submit"));
    form.show(player).then(res => {
        if (res.canceled) return;
        const target = list[res.formValues[0]];
        const creative = String(target.getGameMode()).toLowerCase() === "creative";
        if (creative) target.runCommand("gamemode s @s");
        target.runCommand("kill @s");
        if (creative) target.runCommand("gamemode c @s");
    });
}

// ============================================================
// LOOPS
// ============================================================
system.runTimeout(() => {
    loadTimezone();
    loadData();
}, 40);

system.runInterval(saveData, 1200);

system.runInterval(() => {
    for (const [id, time] of cooldowns) {
        if (Date.now() - time >= 120000) cooldowns.delete(id);
    }
}, 6000);

const FORMS = {
    "ft:TypeNameForm": TypeNameForm,
    "ft:admin_form": admin_form,
    "ft:kick_player": kick_player,
    "ft:track_player": track_player,
    "ft:OpenAdminReports": AdminReportForm,
    "ft:setting_form": setting_form,
    "ft:betakill": betakill,
    "ft:ResetReportData": player => {
        if (!player.hasTag("admin")) return;
        resetAllData();
        send(player, T("msg_deleted_report", "ALL"));
    }
};

system.runInterval(() => {
    for (const player of world.getPlayers()) {
        for (const [tag, open] of Object.entries(FORMS)) {
            if (!player.hasTag(tag)) continue;
            player.removeTag(tag);
            open(player);
        }
    }
}, 20);
