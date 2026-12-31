/***********************************************************************************
Description: Clean, context-aware neon SVG diagrams for the Controls menu.
Renders either a Gamepad schematic (showing all gamepad functions) or a Keyboard
schematic (showing the equivalent keyboard bindings), depending on active input context.
***********************************************************************************/

/**
 * Renders the Gamepad schematic SVG with crisp callout lines pointing to every
 * mapped trigger, bumper, stick, D-pad, and face/menu button.
 */
export function renderGamepadControlsSvg(): string {
	return `
<svg class="controls-diagram-svg controls-gamepad-svg" viewBox="0 0 920 430" role="img" aria-label="Gamepad Controls Diagram" xmlns="http://www.w3.org/2000/svg">
	<defs>
		<linearGradient id="gpBodyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
			<stop offset="0%" stop-color="#102042" />
			<stop offset="55%" stop-color="#09132b" />
			<stop offset="100%" stop-color="#060c1d" />
		</linearGradient>
		<linearGradient id="gpGripGrad" x1="0%" y1="0%" x2="100%" y2="100%">
			<stop offset="0%" stop-color="#13264d" />
			<stop offset="100%" stop-color="#070e21" />
		</linearGradient>
		<filter id="ctrlGlowCyan" x="-30%" y="-30%" width="160%" height="160%">
			<feGaussianBlur stdDeviation="2.6" result="blur" />
			<feMerge>
				<feMergeNode in="blur" />
				<feMergeNode in="SourceGraphic" />
			</feMerge>
		</filter>
	</defs>

	<!-- Subtle center aura behind controller -->
	<ellipse cx="460" cy="230" rx="205" ry="125" fill="rgba(0, 175, 255, 0.06)" />

	<!-- ==================== TRIGGERS (LT / RT) ==================== -->
	<!-- LT Trigger -->
	<path d="M 332 102 C 338 78, 368 74, 388 86 L 386 112 L 328 118 Z"
		fill="rgba(255, 123, 84, 0.22)" stroke="#ff7b54" stroke-width="2" />
	<text x="360" y="99" class="svg-btn-label" fill="#ffd2c2">LT</text>

	<!-- RT Trigger -->
	<path d="M 588 102 C 582 78, 552 74, 532 86 L 534 112 L 592 118 Z"
		fill="rgba(0, 245, 200, 0.22)" stroke="#00f5c8" stroke-width="2" />
	<text x="560" y="99" class="svg-btn-label" fill="#c7fff3">RT</text>

	<!-- ==================== BUMPERS (LB / RB) ==================== -->
	<!-- LB Bumper -->
	<path d="M 306 134 C 314 114, 356 106, 396 114 L 396 132 C 362 126, 326 132, 310 146 Z"
		fill="rgba(0, 229, 255, 0.22)" stroke="#00e5ff" stroke-width="2" />
	<text x="352" y="125" class="svg-btn-label-sm" fill="#d8faff">LB</text>

	<!-- RB Bumper -->
	<path d="M 614 134 C 606 114, 564 106, 524 114 L 524 132 C 558 126, 594 132, 610 146 Z"
		fill="rgba(0, 229, 255, 0.22)" stroke="#00e5ff" stroke-width="2" />
	<text x="568" y="125" class="svg-btn-label-sm" fill="#d8faff">RB</text>

	<!-- ==================== CONTROLLER SHELL ==================== -->
	<path d="M 314 142
		C 340 124, 392 126, 422 132
		L 498 132
		C 528 126, 580 124, 606 142
		C 634 162, 650 222, 652 284
		C 654 334, 634 366, 606 368
		C 578 370, 560 338, 540 304
		C 526 282, 514 276, 496 276
		L 424 276
		C 406 276, 394 282, 380 304
		C 360 338, 342 370, 314 368
		C 286 366, 266 334, 268 284
		C 270 222, 286 162, 314 142 Z"
		fill="url(#gpBodyGrad)" stroke="#2b74b8" stroke-width="2.4" />

	<!-- Subtle inner contour -->
	<path d="M 326 156 C 350 140, 392 142, 422 148 L 498 148 C 528 142, 570 140, 594 156"
		fill="none" stroke="rgba(0, 210, 255, 0.22)" stroke-width="1.4" />
	<!-- Center cyber emblem -->
	<circle cx="460" cy="176" r="13" fill="rgba(0, 180, 255, 0.10)" stroke="rgba(0, 210, 255, 0.35)" stroke-width="1.4" />
	<polygon points="460,168 467,176 460,184 453,176" fill="rgba(0, 229, 255, 0.45)" />

	<!-- ==================== CENTER MENU BUTTONS ==================== -->
	<!-- Select/Back (dimmed unused) -->
	<rect x="415" y="196" width="24" height="12" rx="6" fill="rgba(25, 45, 82, 0.65)" stroke="rgba(75, 115, 170, 0.38)" stroke-width="1.2" />
	<!-- Start / Menu (ACTIVE) -->
	<rect x="481" y="195" width="28" height="14" rx="7" fill="rgba(0, 229, 255, 0.28)" stroke="#00f0ff" stroke-width="2" filter="url(#ctrlGlowCyan)" />
	<line x1="489" y1="199" x2="501" y2="199" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" />
	<line x1="489" y1="202" x2="501" y2="202" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" />
	<line x1="489" y1="205" x2="501" y2="205" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" />

	<!-- ==================== LEFT STICK (ACTIVE) ==================== -->
	<circle cx="354" cy="202" r="30" fill="rgba(0, 229, 255, 0.12)" stroke="#00f0ff" stroke-width="2.2" filter="url(#ctrlGlowCyan)" />
	<circle cx="354" cy="202" r="20" fill="#0d2247" stroke="#6ceeff" stroke-width="1.6" />
	<text x="354" y="206" class="svg-btn-label-sm" fill="#ffffff">L</text>

	<!-- ==================== D-PAD (ACTIVE) ==================== -->
	<path d="M 398 242 H 416 V 260 H 434 V 278 H 416 V 296 H 398 V 278 H 380 V 260 H 398 Z"
		fill="rgba(76, 195, 255, 0.20)" stroke="#4cc3ff" stroke-width="2" stroke-linejoin="round" />
	<polygon points="407,246 403,253 411,253" fill="#b8ebff" />
	<polygon points="407,292 403,285 411,285" fill="#b8ebff" />
	<polygon points="384,269 391,265 391,273" fill="#b8ebff" />
	<polygon points="430,269 423,265 423,273" fill="#b8ebff" />

	<!-- ==================== RIGHT STICK (DIMMED UNUSED) ==================== -->
	<circle cx="514" cy="268" r="26" fill="rgba(14, 28, 56, 0.72)" stroke="rgba(70, 110, 165, 0.35)" stroke-width="1.5" />
	<circle cx="514" cy="268" r="16" fill="rgba(10, 20, 42, 0.85)" stroke="rgba(70, 110, 165, 0.28)" stroke-width="1.2" />
	<text x="514" y="272" class="svg-btn-label-dim">R</text>

	<!-- ==================== FACE BUTTONS (Y dim, X/B/A ACTIVE) ==================== -->
	<!-- Y (unused, dimmed) -->
	<circle cx="568" cy="172" r="15" fill="rgba(18, 32, 60, 0.7)" stroke="rgba(85, 120, 170, 0.35)" stroke-width="1.4" />
	<text x="568" y="177" class="svg-btn-label-dim">Y</text>

	<!-- X (ACTIVE - Strafe) -->
	<circle cx="536" cy="204" r="16" fill="rgba(255, 95, 208, 0.26)" stroke="#ff5fd0" stroke-width="2.2" filter="url(#ctrlGlowCyan)" />
	<text x="536" y="209" class="svg-btn-label" fill="#ffd8f4">X</text>

	<!-- B (ACTIVE - Back / Close) -->
	<circle cx="600" cy="204" r="16" fill="rgba(255, 77, 109, 0.26)" stroke="#ff4d6d" stroke-width="2.2" filter="url(#ctrlGlowCyan)" />
	<text x="600" y="209" class="svg-btn-label" fill="#ffd4dc">B</text>

	<!-- A (ACTIVE - Jump / Select) -->
	<circle cx="568" cy="236" r="16" fill="rgba(45, 255, 122, 0.26)" stroke="#2dff7a" stroke-width="2.2" filter="url(#ctrlGlowCyan)" />
	<text x="568" y="241" class="svg-btn-label" fill="#d4ffe2">A</text>

	<!-- ==================== LEADER LINES & CALLOUTS ==================== -->
	<!-- TOP CENTER: START -> PAUSE / MENU -->
	<polyline points="495,195 495,46 460,46" class="svg-leader" stroke="#00e5ff" />
	<circle cx="495" cy="195" r="3" fill="#00e5ff" />
	<text x="460" y="24" class="svg-callout-title" text-anchor="middle" fill="#ffffff">PAUSE / MENU</text>
	<text x="460" y="39" class="svg-callout-sub" text-anchor="middle">START BUTTON</text>

	<!-- LEFT 1: LT -> BRAKE / REWIND -->
	<polyline points="342,84 260,64 218,64" class="svg-leader" stroke="#ff7b54" />
	<circle cx="342" cy="84" r="3" fill="#ff7b54" />
	<text x="208" y="59" class="svg-callout-title" text-anchor="end" fill="#ffb8a0">BRAKE / REWIND</text>
	<text x="208" y="75" class="svg-callout-sub" text-anchor="end">LT (HOLD)</text>

	<!-- LEFT 2: LB -> PREV CAMERA -->
	<polyline points="326,120 256,128 218,128" class="svg-leader" stroke="#00e5ff" />
	<circle cx="326" cy="120" r="3" fill="#00e5ff" />
	<text x="208" y="124" class="svg-callout-title" text-anchor="end" fill="#9bf4ff">PREV CAMERA</text>
	<text x="208" y="140" class="svg-callout-sub" text-anchor="end">LB BUMPER</text>

	<!-- LEFT 3: LEFT STICK -> STEER / MENU -->
	<polyline points="324,202 218,202" class="svg-leader" stroke="#00f0ff" />
	<circle cx="324" cy="202" r="3" fill="#00f0ff" />
	<text x="208" y="198" class="svg-callout-title" text-anchor="end" fill="#ffffff">STEER / MENU</text>
	<text x="208" y="214" class="svg-callout-sub" text-anchor="end">LEFT STICK</text>

	<!-- LEFT 4: D-PAD -> STEER / SPEED / BRAKE -->
	<polyline points="380,276 266,296 218,296" class="svg-leader" stroke="#4cc3ff" />
	<circle cx="380" cy="276" r="3" fill="#4cc3ff" />
	<text x="208" y="291" class="svg-callout-title" text-anchor="end" fill="#a8e0ff">STEER &amp; SPEED</text>
	<text x="208" y="307" class="svg-callout-sub" text-anchor="end">D-PAD · ↑ BOOST · ↓ BRAKE</text>

	<!-- RIGHT 1: RT -> ACCELERATE -->
	<polyline points="578,84 660,64 702,64" class="svg-leader" stroke="#00f5c8" />
	<circle cx="578" cy="84" r="3" fill="#00f5c8" />
	<text x="712" y="59" class="svg-callout-title" text-anchor="start" fill="#9effec">ACCELERATE</text>
	<text x="712" y="75" class="svg-callout-sub" text-anchor="start">RT (HOLD)</text>

	<!-- RIGHT 2: RB -> NEXT CAMERA -->
	<polyline points="594,120 664,128 702,128" class="svg-leader" stroke="#00e5ff" />
	<circle cx="594" cy="120" r="3" fill="#00e5ff" />
	<text x="712" y="124" class="svg-callout-title" text-anchor="start" fill="#9bf4ff">NEXT CAMERA</text>
	<text x="712" y="140" class="svg-callout-sub" text-anchor="start">RB BUMPER</text>

	<!-- RIGHT 3: B -> BACK / CLOSE -->
	<polyline points="616,204 702,204" class="svg-leader" stroke="#ff4d6d" />
	<circle cx="616" cy="204" r="3" fill="#ff4d6d" />
	<text x="712" y="199" class="svg-callout-title" text-anchor="start" fill="#ffadc0">BACK / MENU</text>
	<text x="712" y="215" class="svg-callout-sub" text-anchor="start">B BUTTON</text>

	<!-- RIGHT 4: A -> JUMP / RESPAWN / SELECT -->
	<polyline points="582,246 668,284 702,284" class="svg-leader" stroke="#2dff7a" />
	<circle cx="582" cy="246" r="3" fill="#2dff7a" />
	<text x="712" y="279" class="svg-callout-title" text-anchor="start" fill="#a8ffc7">JUMP / SELECT</text>
	<text x="712" y="295" class="svg-callout-sub" text-anchor="start">A · LEAP, RESPAWN, CONFIRM</text>

	<!-- BOTTOM RIGHT: X -> STRAFE -->
	<polyline points="536,220 536,360 702,360" class="svg-leader" stroke="#ff5fd0" />
	<circle cx="536" cy="220" r="3" fill="#ff5fd0" />
	<text x="712" y="355" class="svg-callout-title" text-anchor="start" fill="#ffb8eb">STRAFE</text>
	<text x="712" y="371" class="svg-callout-sub" text-anchor="start">X (HOLD) + TURN</text>
</svg>`;
}

/**
 * Renders the Keyboard schematic SVG highlighting the exact keyboard equivalents
 * of all gamepad functions, with clean callout pointer lines and labels.
 */
export function renderKeyboardControlsSvg(hasChat: boolean): string {
	const key = (
		x: number,
		y: number,
		w: number,
		h: number,
		label = '',
		accent?: { fill: string; stroke: string; text: string },
		arrowDir?: 'up' | 'down' | 'left' | 'right'
	): string => {
		const fill = accent ? accent.fill : 'rgba(13, 25, 52, 0.82)';
		const stroke = accent ? accent.stroke : 'rgba(52, 88, 145, 0.42)';
		const sw = accent ? 2 : 1.1;
		const textFill = accent ? accent.text : 'rgba(120, 155, 200, 0.35)';
		const fontSize = label.length > 3 ? 10.5 : 13;
		const filterAttr = accent ? ' filter="url(#kbGlow)"' : '';
		const cx = x + w * 0.5;
		const cy = y + h * 0.5;
		let inner = '';
		if (arrowDir) {
			// Crisp, large geometric arrow glyph centered inside the keycap
			let pts = '';
			if (arrowDir === 'up') {
				pts = `${cx},${cy - 10} ${cx + 8.5},${cy - 1} ${cx + 3.2},${cy - 1} ${cx + 3.2},${cy + 9.5} ${cx - 3.2},${cy + 9.5} ${cx - 3.2},${cy - 1} ${cx - 8.5},${cy - 1}`;
			} else if (arrowDir === 'down') {
				pts = `${cx},${cy + 10} ${cx + 8.5},${cy + 1} ${cx + 3.2},${cy + 1} ${cx + 3.2},${cy - 9.5} ${cx - 3.2},${cy - 9.5} ${cx - 3.2},${cy + 1} ${cx - 8.5},${cy + 1}`;
			} else if (arrowDir === 'left') {
				pts = `${cx - 10.5},${cy} ${cx - 1.5},${cy - 8} ${cx - 1.5},${cy - 3} ${cx + 10},${cy - 3} ${cx + 10},${cy + 3} ${cx - 1.5},${cy + 3} ${cx - 1.5},${cy + 8}`;
			} else {
				pts = `${cx + 10.5},${cy} ${cx + 1.5},${cy - 8} ${cx + 1.5},${cy - 3} ${cx - 10},${cy - 3} ${cx - 10},${cy + 3} ${cx + 1.5},${cy + 3} ${cx + 1.5},${cy + 8}`;
			}
			inner = `<polygon points="${pts}" fill="${textFill}" />`;
		} else if (label) {
			inner = `<text x="${cx}" y="${cy + 4}" class="svg-kb-key" font-size="${fontSize}" fill="${textFill}">${label}</text>`;
		}
		return `
			<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${filterAttr} />
			${inner}
		`;
	};

	// Keyboard deck geometry: centered horizontally (x = 96..824, y = 114..304)
	// Main block: x = 110..670; Arrow cluster: x = 688..810
	const R0 = 124; // Esc + Function row
	const R1 = 160; // Number row
	const R2 = 196; // QWERTY row
	const R3 = 232; // ASDF + Enter row
	const R4 = 268; // Shift + ZXCV + < > row (Wait: arrows sit cleanly at bottom-right!)
	// Actually let's use classic 5-row compact layout (R1=Esc/Nums, R2=QWERTY, R3=ASDF/Enter, R4=Shift/<>, R5=Space/Arrows)
	// Let's lay it out with generous 36px rows so every keycap is crisp and spacious!
	const K = 32; // key height
	const G = 4;  // gap
	const y1 = 118; // Esc + numbers
	const y2 = y1 + K + G; // 154: Tab + QWERTY
	const y3 = y2 + K + G; // 190: Caps + ASDF + Enter
	const y4 = y3 + K + G; // 226: Shift + ZXCV + , . / + RShift
	const y5 = y4 + K + G; // 262: Ctrl Alt Space Alt Ctrl  |  Arrows

	const escAccent = { fill: 'rgba(255, 77, 109, 0.28)', stroke: '#ff4d6d', text: '#ffd4dc' };
	const enterAccent = { fill: 'rgba(110, 231, 255, 0.24)', stroke: '#6ee7ff', text: '#e8fcff' };
	const shiftAccent = { fill: 'rgba(255, 95, 208, 0.26)', stroke: '#ff5fd0', text: '#ffd8f4' };
	const spaceAccent = { fill: 'rgba(45, 255, 122, 0.26)', stroke: '#2dff7a', text: '#d8ffe5' };
	const camAccent = { fill: 'rgba(0, 229, 255, 0.26)', stroke: '#00e5ff', text: '#e0fbff' };
	const upAccent = { fill: 'rgba(0, 245, 200, 0.28)', stroke: '#00f5c8', text: '#d0fff6' };
	const downAccent = { fill: 'rgba(255, 123, 84, 0.28)', stroke: '#ff7b54', text: '#ffd6c7' };
	const lrAccent = { fill: 'rgba(0, 229, 255, 0.28)', stroke: '#00f0ff', text: '#ffffff' };

	let keys = '';
	const bx = 112;

	// Row 1: ESC + 12 muted keys + Backspace
	keys += key(bx, y1, 44, K, 'ESC', escAccent);
	for (let i = 0; i < 12; i++) {
		keys += key(bx + 48 + i * 36, y1, 32, K);
	}
	keys += key(bx + 48 + 12 * 36, y1, 64, K);

	// Row 2: Tab + 12 muted keys + backslash
	keys += key(bx, y2, 54, K);
	for (let i = 0; i < 12; i++) {
		keys += key(bx + 58 + i * 36, y2, 32, K);
	}
	keys += key(bx + 58 + 12 * 36, y2, 54, K);

	// Row 3: Caps + 11 muted keys + ENTER
	keys += key(bx, y3, 66, K);
	for (let i = 0; i < 11; i++) {
		keys += key(bx + 70 + i * 36, y3, 32, K);
	}
	const enterX = bx + 70 + 11 * 36; // 578
	const enterW = 78; // ends at 656
	keys += key(enterX, y3, enterW, K, 'ENTER', enterAccent);

	// Row 4: SHIFT + 7 muted keys + < + > + / + RSHIFT
	keys += key(bx, y4, 84, K, 'SHIFT', shiftAccent);
	for (let i = 0; i < 7; i++) {
		keys += key(bx + 88 + i * 36, y4, 32, K);
	}
	const commaX = bx + 88 + 7 * 36; // 452
	const periodX = commaX + 36;      // 488
	keys += key(commaX, y4, 32, K, '&lt;', camAccent);
	keys += key(periodX, y4, 32, K, '&gt;', camAccent);
	keys += key(periodX + 36, y4, 32, K);
	keys += key(periodX + 72, y4, 96, K, 'SHIFT', shiftAccent);

	// Row 5: Ctrl Win Alt + SPACE + Alt Ctrl
	keys += key(bx, y5, 48, K);
	keys += key(bx + 52, y5, 44, K);
	keys += key(bx + 100, y5, 48, K);
	const spaceX = bx + 152; // 264
	const spaceW = 244;      // 264..508
	keys += key(spaceX, y5, spaceW, K, 'SPACE', spaceAccent);
	keys += key(spaceX + spaceW + 4, y5, 46, K);
	keys += key(spaceX + spaceW + 54, y5, 46, K);
	keys += key(spaceX + spaceW + 104, y5, 44, K);

	// Arrow cluster on the right (x = 684..804, aligned with y4 & y5)
	const ax = 684;
	const arrowUpX = ax + 40;
	const arrowLeftX = ax;
	const arrowDownX = ax + 40;
	const arrowRightX = ax + 80;
	keys += key(arrowUpX, y4, 36, K, '', upAccent, 'up');
	keys += key(arrowLeftX, y5, 36, K, '', lrAccent, 'left');
	keys += key(arrowDownX, y5, 36, K, '', downAccent, 'down');
	keys += key(arrowRightX, y5, 36, K, '', lrAccent, 'right');

	// Suppress unused row constants cleanly
	void R0; void R1; void R2; void R3; void R4;

	const enterTitle = hasChat ? 'SELECT / CHAT' : 'SELECT / CONFIRM';

	return `
<svg class="controls-diagram-svg controls-keyboard-svg" viewBox="0 0 920 430" role="img" aria-label="Keyboard Controls Diagram" xmlns="http://www.w3.org/2000/svg">
	<defs>
		<linearGradient id="kbDeckGrad" x1="0%" y1="0%" x2="0%" y2="100%">
			<stop offset="0%" stop-color="#0f1f40" />
			<stop offset="100%" stop-color="#060c1e" />
		</linearGradient>
		<filter id="kbGlow" x="-30%" y="-30%" width="160%" height="160%">
			<feGaussianBlur stdDeviation="2.4" result="blur" />
			<feMerge>
				<feMergeNode in="blur" />
				<feMergeNode in="SourceGraphic" />
			</feMerge>
		</filter>
	</defs>

	<!-- Subtle center glow behind keyboard deck -->
	<rect x="86" y="96" width="748" height="222" rx="18" fill="rgba(0, 175, 255, 0.05)" />

	<!-- Keyboard Deck Chassis -->
	<rect x="96" y="104" width="728" height="206" rx="12" fill="url(#kbDeckGrad)" stroke="#2b74b8" stroke-width="2.2" />
	<!-- Subtle divider between main block and arrow cluster -->
	<line x1="670" y1="116" x2="670" y2="298" stroke="rgba(0, 210, 255, 0.16)" stroke-width="1.2" />

	<!-- Keys -->
	${keys}

	<!-- ==================== TOP CALLOUTS ==================== -->
	<!-- TOP-1: ESC -> PAUSE / MENU -->
	<polyline points="134,118 134,58 156,58" class="svg-leader" stroke="#ff4d6d" />
	<circle cx="134" cy="118" r="3" fill="#ff4d6d" />
	<text x="164" y="63" class="svg-callout-title" text-anchor="start" fill="#ffadc0">PAUSE / MENU</text>

	<!-- TOP-2: < > -> CYCLE CAMERA -->
	<polyline points="468,226 468,78 504,78 504,226" class="svg-leader" stroke="#00e5ff" />
	<polyline points="486,78 486,58 456,58" class="svg-leader" stroke="#00e5ff" />
	<circle cx="468" cy="226" r="3" fill="#00e5ff" />
	<circle cx="504" cy="226" r="3" fill="#00e5ff" />
	<text x="448" y="63" class="svg-callout-title" text-anchor="end" fill="#9bf4ff">CYCLE CAMERA</text>

	<!-- TOP-3: ENTER -> SELECT / CHAT -->
	<polyline points="617,190 617,44 636,44" class="svg-leader" stroke="#6ee7ff" />
	<circle cx="617" cy="190" r="3" fill="#6ee7ff" />
	<text x="644" y="49" class="svg-callout-title" text-anchor="start" fill="#c8f6ff">${enterTitle}</text>

	<!-- TOP-4: UP ARROW -> ACCELERATE -->
	<polyline points="742,226 742,76 774,76" class="svg-leader" stroke="#00f5c8" />
	<circle cx="742" cy="226" r="3" fill="#00f5c8" />
	<text x="782" y="81" class="svg-callout-title" text-anchor="start" fill="#9effec">ACCELERATE</text>

	<!-- ==================== BOTTOM CALLOUTS ==================== -->
	<!-- BOTTOM-1: SHIFT -> STRAFE -->
	<polyline points="112,242 66,242 66,360 96,360" class="svg-leader" stroke="#ff5fd0" />
	<circle cx="112" cy="242" r="3" fill="#ff5fd0" />
	<text x="104" y="357" class="svg-callout-title" text-anchor="start" fill="#ffb8eb">STRAFE</text>
	<text x="104" y="376" class="svg-callout-sub" text-anchor="start">Hold SHIFT +</text>
	<polygon points="200,372 207.5,366 207.5,369.6 216.5,369.6 216.5,374.4 207.5,374.4 207.5,378" fill="#d8faff" />
	<text x="225" y="376" class="svg-callout-sub" text-anchor="middle">/</text>
	<polygon points="250,372 242.5,366 242.5,369.6 233.5,369.6 233.5,374.4 242.5,374.4 242.5,378" fill="#d8faff" />

	<!-- BOTTOM-2: SPACE -> JUMP / SELECT -->
	<polyline points="386,294 386,356" class="svg-leader" stroke="#2dff7a" />
	<circle cx="386" cy="294" r="3" fill="#2dff7a" />
	<text x="386" y="377" class="svg-callout-title" text-anchor="middle" fill="#a8ffc7">JUMP / SELECT</text>

	<!-- BOTTOM-3: DOWN ARROW -> BRAKE / REWIND -->
	<polyline points="742,294 742,360 710,360" class="svg-leader" stroke="#ff7b54" />
	<circle cx="742" cy="294" r="3" fill="#ff7b54" />
	<text x="702" y="365" class="svg-callout-title" text-anchor="end" fill="#ffb8a0">BRAKE / REWIND</text>

	<!-- BOTTOM-4: LEFT / RIGHT ARROWS -> STEER -->
	<polyline points="800,278 844,278 844,356" class="svg-leader" stroke="#00f0ff" />
	<circle cx="800" cy="278" r="3" fill="#00f0ff" />
	<text x="844" y="377" class="svg-callout-title" text-anchor="middle" fill="#ffffff">STEER</text>
</svg>`;
}
