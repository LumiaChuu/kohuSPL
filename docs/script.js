document.addEventListener('DOMContentLoaded', function() {
    // --- DOM ELEMENT SELECTION ---
    const dom = {
        sliders: {
            day: document.getElementById('day-of-year'),
            time: document.getElementById('time-of-day'),
            cloud: document.getElementById('cloud-cover'),
            temp: document.getElementById('temperature'),
            area: document.getElementById('panel-area'),
            efficiency: document.getElementById('panel-efficiency'),
            angle: document.getElementById('panel-angle'),
        },
        values: {
            day: document.getElementById('day-value'),
            time: document.getElementById('time-value'),
            cloud: document.getElementById('cloud-value'),
            temp: document.getElementById('temperature-value'),
            area: document.getElementById('area-value'),
            efficiency: document.getElementById('efficiency-value'),
            angle: document.getElementById('angle-value'),
        },
        inputs: {
            cost: document.getElementById('system-cost'),
            rate: document.getElementById('electricity-rate'),
        },
        outputs: {
            power: document.getElementById('current-power'),
            dailyEnergy: document.getElementById('daily-energy'),
            actualEfficiency: document.getElementById('actual-efficiency'),
            savings: document.getElementById('monthly-savings'),
            roi: document.getElementById('roi'),
            sunTimes: document.getElementById('sun-times'),
        },
        buttons: {
            animate: document.getElementById('toggle-animation'),
            reset: document.getElementById('reset-simulation'),
        },
        visuals: {
            sky: document.querySelector('.sky'),
            sun: document.querySelector('.sun'),
            sunRays: document.querySelector('.sun-rays'),
            moon: document.querySelector('.moon'),
            stars: document.querySelector('.stars'),
            clouds: document.querySelectorAll('.cloud'),
            panel: document.querySelector('.solar-panel'),
            panelShadow: document.querySelector('.panel-shadow'),
            panelCells: document.querySelector('.panel-cells'),
        },
        status: document.getElementById('day-night-status'),
        powerIndicator: document.getElementById('power-indicator'),
    };

    // --- SIMULATION CONSTANTS & STATE ---
    const SOLAR_CONSTANT = 1361; // W/m²
    const TEMP_COEFFICIENT = -0.004; // -0.4% per °C, typical for silicon panels
    const LATITUDE = -6.2; // Jakarta
    let animationInterval = null;
    let powerChart;
    const defaultValues = {
        day: 172, time: 12, cloud: 20, temp: 25,
        area: 10, efficiency: 22, angle: 15,
        cost: 25000000, rate: 1445
    };

    // --- INITIALIZATION ---
    function init() {
        setupEventListeners();
        initStars();
        // Chart harus dibuat SEBELUM resetSimulation()/runFullUpdate() memanggil updateChart(),
        // jika tidak updateChart membaca powerChart yang masih undefined dan melempar error.
        initChart();
        resetSimulation(); // resetSimulation sudah memanggil runFullUpdate()
    }

    function setupEventListeners() {
        Object.values(dom.sliders).forEach(slider => slider.addEventListener('input', runFullUpdate));
        Object.values(dom.inputs).forEach(input => input.addEventListener('input', runFullUpdate));
        dom.buttons.animate.addEventListener('click', toggleAnimation);
        dom.buttons.reset.addEventListener('click', resetSimulation);
    }

    function resetSimulation() {
        if (animationInterval) toggleAnimation(); // Stop animation if running
        dom.sliders.day.value = defaultValues.day;
        dom.sliders.time.value = defaultValues.time;
        dom.sliders.cloud.value = defaultValues.cloud;
        dom.sliders.temp.value = defaultValues.temp;
        dom.sliders.area.value = defaultValues.area;
        dom.sliders.efficiency.value = defaultValues.efficiency;
        dom.sliders.angle.value = defaultValues.angle;
        dom.inputs.cost.value = defaultValues.cost;
        dom.inputs.rate.value = defaultValues.rate;
        runFullUpdate();
    }

    // --- CORE CALCULATION LOGIC ---
    function getSimulationParameters() {
        return {
            day: parseInt(dom.sliders.day.value, 10),
            time: parseFloat(dom.sliders.time.value),
            cloudCover: parseInt(dom.sliders.cloud.value, 10) / 100,
            temp: parseInt(dom.sliders.temp.value, 10),
            area: parseInt(dom.sliders.area.value, 10),
            baseEfficiency: parseFloat(dom.sliders.efficiency.value) / 100,
            panelAngle: parseInt(dom.sliders.angle.value, 10),
            cost: parseFloat(dom.inputs.cost.value) || 0,
            rate: parseFloat(dom.inputs.rate.value) || 0,
        };
    }

    // Clamp value to [-1, 1] so Math.acos never returns NaN from float error.
    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    function calculateSolarAngles(day, time, latitude = LATITUDE) {
        const declination = -23.45 * Math.cos((2 * Math.PI / 365) * (day + 10));

        const latRad = latitude * Math.PI / 180;
        const declRad = declination * Math.PI / 180;
        const hourRad = (15 * (time - 12)) * Math.PI / 180;

        const sinAltitude = Math.sin(latRad) * Math.sin(declRad)
            + Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourRad);
        const altitude = Math.asin(clamp(sinAltitude, -1, 1)) * 180 / Math.PI;

        // Azimuth sejati dari utara, searah jarum jam (0=Utara, 90=Timur, 180=Selatan, 360=Barat).
        // Komponen timur/utara vektor matahari; atan2 menangani semua kuadran,
        // termasuk matahari di utara saat tengah hari di belahan bumi selatan (mis. Jakarta, Juni).
        const east = -Math.cos(declRad) * Math.sin(hourRad);
        const north = Math.sin(declRad) * Math.cos(latRad)
            - Math.cos(declRad) * Math.cos(hourRad) * Math.sin(latRad);
        const azimuth = ((Math.atan2(east, north) * 180 / Math.PI) + 360) % 360;

        return { altitude, azimuth };
    }

    function calculatePower(params, solarAngles) {
        if (solarAngles.altitude <= 0) return { power: 0, actualEfficiency: 0 };

        const altRad = solarAngles.altitude * Math.PI / 180;
        const panelAngleRad = params.panelAngle * Math.PI / 180;

        // 1. Irradiance based on sun altitude and clouds
        const airMass = 1 / (Math.sin(altRad) + 0.50572 * Math.pow(altRad * 180 / Math.PI + 6.07995, -1.6364));
        const directIrradiance = SOLAR_CONSTANT * Math.pow(0.7, Math.pow(airMass, 0.678)) * (1 - params.cloudCover);

        // 2. Angle of Incidence Factor. Panel diasumsikan menghadap khatulistiwa:
        // selatan (180°) di belahan utara, utara (0°) di belahan selatan.
        const panelAzimuth = LATITUDE >= 0 ? 180 : 0;
        const incidenceAngle = Math.acos(clamp(
            Math.sin(altRad) * Math.cos(panelAngleRad)
            + Math.cos(altRad) * Math.sin(panelAngleRad) * Math.cos((solarAngles.azimuth - panelAzimuth) * Math.PI / 180),
            -1, 1
        ));
        const angleFactor = Math.cos(incidenceAngle);

        // 3. Temperature Factor
        const panelTemp = params.temp + (directIrradiance / 800) * 20;
        const tempFactor = 1 + (panelTemp - 25) * TEMP_COEFFICIENT;

        // 4. Final Power Calculation
        const effectiveIrradiance = directIrradiance * (angleFactor > 0 ? angleFactor : 0);
        const power = effectiveIrradiance * params.area * params.baseEfficiency * tempFactor;
        const actualEfficiency = params.baseEfficiency * tempFactor * (angleFactor > 0 ? angleFactor : 0);

        return {
            power: power > 0 ? power : 0,
            actualEfficiency: actualEfficiency > 0 ? actualEfficiency : 0,
        };
    }

    // Estimate sunrise & sunset by bisection on solar altitude = 0.
    function calculateSunTimes(day) {
        const findCrossing = (from, to, rising) => {
            let lo = from, hi = to;
            for (let i = 0; i < 50; i++) {
                const mid = (lo + hi) / 2;
                const alt = calculateSolarAngles(day, mid).altitude;
                if ((rising && alt > 0) || (!rising && alt < 0)) {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            return (lo + hi) / 2;
        };

        const hasSun = calculateSolarAngles(day, 12).altitude > 0;
        if (!hasSun) return { sunrise: null, sunset: null };

        // Sunrise between 00:00 and 12:00; sunset between 12:00 and 24:00.
        const sunrise = findCrossing(0, 12, true);
        const sunset = findCrossing(12, 24, false);
        return { sunrise, sunset };
    }

    // Cache hasil bisection per hari agar tidak dihitung ulang di setiap update slider/animasi.
    let sunTimesCache = { day: null, value: null };
    function getSunTimes(day) {
        if (sunTimesCache.day !== day) {
            sunTimesCache = { day, value: calculateSunTimes(day) };
        }
        return sunTimesCache.value;
    }

    // Kurva daya sepanjang hari (05:00–19:00, interval 0,5 jam) — dipakai chart & energi harian.
    function computePowerCurve(params) {
        const data = [];
        for (let t = 5; t <= 19; t += 0.5) {
            data.push(calculatePower(params, calculateSolarAngles(params.day, t)).power);
        }
        return data;
    }

    function formatTimeHM(decimalHours) {
        if (decimalHours == null) return '--';
        const totalMinutes = Math.round(decimalHours * 60);
        const h = Math.floor(totalMinutes / 60) % 24;
        const m = totalMinutes % 60;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }

    function formatIDR(value) {
        return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value);
    }

    // --- UPDATE FUNCTIONS ---
    function runFullUpdate() {
        const params = getSimulationParameters();
        const solarAngles = calculateSolarAngles(params.day, params.time);
        const { power, actualEfficiency } = calculatePower(params, solarAngles);

        updateDisplayValues(params, solarAngles);
        updateVisualization(params, solarAngles, power);
        const maxPower = params.area * 200;
        updateOutputMetrics(power, actualEfficiency, maxPower);
        const powerCurve = computePowerCurve(params);
        updateChart(powerCurve);
        updateFinancials(params, powerCurve);
    }

    // Semantika benar: daya semakin tinggi, tingkat semakin baik.
    function powerLevel(power, maxPower) {
        const ratio = maxPower > 0 ? power / maxPower : 0;
        if (ratio <= 0) return 'off';
        if (ratio < 0.33) return 'low';
        if (ratio < 0.7) return 'fair';
        return 'good';
    }

    function updateDisplayValues(params, solarAngles) {
        // Tahun non-kabisat (2023) agar pemetaan hari-ke sesuai kalender umum: hari 172 = 21 Juni.
        // Tahun kabisat 2024 menggeser setelah Februari menjadi 20 Juni.
        const date = new Date(Date.UTC(2023, 0, params.day));
        const options = { month: 'long', day: 'numeric' };
        dom.values.day.textContent = `${params.day} (${date.toLocaleDateString('id-ID', options)})`;
        const hours = Math.floor(params.time);
        const minutes = (params.time % 1) * 60;
        dom.values.time.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        dom.values.cloud.textContent = `${Math.round(params.cloudCover * 100)}%`;
        dom.values.temp.textContent = `${params.temp}°C`;
        dom.values.area.textContent = `${params.area} m²`;
        dom.values.efficiency.textContent = `${(params.baseEfficiency * 100).toFixed(1)}%`;
        dom.values.angle.textContent = `${params.panelAngle}°`;

        // Aksesibilitas slider: nilai native range sudah ditangani browser,
        // cukup sediakan aria-valuetext yang ramah screen reader (mis. "12:30", bukan 12.5)
        dom.sliders.day.setAttribute('aria-valuetext', dom.values.day.textContent);
        dom.sliders.time.setAttribute('aria-valuetext', dom.values.time.textContent);
        dom.sliders.cloud.setAttribute('aria-valuetext', dom.values.cloud.textContent);
        dom.sliders.temp.setAttribute('aria-valuetext', dom.values.temp.textContent);
        dom.sliders.area.setAttribute('aria-valuetext', dom.values.area.textContent);
        dom.sliders.efficiency.setAttribute('aria-valuetext', dom.values.efficiency.textContent);
        dom.sliders.angle.setAttribute('aria-valuetext', dom.values.angle.textContent);

        // Day / night status
        const isNight = solarAngles.altitude <= 0;
        dom.status.textContent = isNight ? 'Malam' : 'Siang';
        dom.status.className = 'status-badge' + (isNight ? ' night' : '');

        // Tahun di footer
        document.getElementById('year').textContent = new Date().getFullYear();
    }

    function updateVisualization(params, solarAngles, power) {
        const isNight = solarAngles.altitude <= 0;
        const { sunrise, sunset } = getSunTimes(params.day);
        const maxAlt = Math.max(calculateSolarAngles(params.day, 12).altitude, 1);

        // Posisi matahari mengikuti progres siang (terbit → terbenam), kiri → kanan.
        // Memetakan azimuth mentah ke sumbu-X akan melompat saat matahari melintasi utara
        // (tengah hari di belahan selatan, mis. Jakarta pada Juni).
        let sunX, sunY;
        if (!isNight && sunrise != null && sunset != null) {
            const progress = clamp((params.time - sunrise) / (sunset - sunrise), 0, 1);
            sunX = 10 + progress * 80;
            sunY = 82 - clamp(solarAngles.altitude / maxAlt, 0, 1) * 68;
        } else {
            sunX = params.time <= 12 ? 5 : 95;
            sunY = 95;
        }

        dom.visuals.sun.style.left = `${sunX}%`;
        dom.visuals.sun.style.top = `${sunY}%`;
        dom.visuals.sun.style.opacity = isNight ? 0 : 1;

        // Bulan bergerak dari barat (pagi) ke timur→barat secara dekoratif:
        // kanan pada dini hari, kiri pada petang; lompatan terjadi saat bulan tak terlihat (siang).
        const moonX = 88 - clamp((params.time - 5) / 14, 0, 1) * 76;
        dom.visuals.moon.style.left = `${moonX}%`;
        dom.visuals.moon.style.top = '26%';
        dom.visuals.moon.style.opacity = isNight ? 1 : 0;

        // Stars (pertahankan variasi kecerahan acak tiap bintang)
        dom.visuals.stars.querySelectorAll('.star').forEach(star => {
            star.style.opacity = isNight ? (star.dataset.baseOpacity || 1) : 0;
        });

        // Sun rays (same position as sun)
        dom.visuals.sunRays.style.opacity = isNight ? 0 : Math.min(1, solarAngles.altitude / 45);
        dom.visuals.sunRays.style.left = `${sunX}%`;
        dom.visuals.sunRays.style.top = `${sunY}%`;

        // Sky color: interpolasi antara warna siang dan malam simulasi
        const skyStyles = getComputedStyle(document.documentElement);
        const dayTop = skyStyles.getPropertyValue('--sky-day-top').trim();
        const dayBottom = skyStyles.getPropertyValue('--sky-day-bottom').trim();
        const nightTop = skyStyles.getPropertyValue('--sky-night-top').trim();
        const nightBottom = skyStyles.getPropertyValue('--sky-night-bottom').trim();
        // t=0 siang penuh (alt ≥ 18°), t=1 malam penuh (alt ≤ −10°); di antaranya transisi fajar/senja
        const t = clamp((18 - solarAngles.altitude) / 28, 0, 1);
        const r1 = interpolateColor(dayTop, nightTop, t);
        const r2 = interpolateColor(dayBottom, nightBottom, t);
        dom.visuals.sky.style.background = `linear-gradient(to bottom, ${r1}, ${r2})`;

        // Cloud animation
        dom.visuals.clouds.forEach((cloud, i) => {
            const speed = 50 + i * 20;
            const startPos = -200 - i * 50;
            cloud.style.transform = `translateX(${(params.time * speed) % (window.innerWidth + 300) + startPos}px)`;
            cloud.style.opacity = Math.min(0.8, params.cloudCover * 2);
        });

        // Panel angle, glow, and energized cells
        dom.visuals.panel.style.transform = `rotateX(${90 - params.panelAngle}deg)`;
        const maxPower = params.area * 200;
        const powerRatio = Math.min(power / maxPower, 1);
        const level = powerLevel(power, maxPower);
        const glowColor = level === 'good' ? 'rgba(34, 197, 94, 0.6)' :
                          level === 'fair' ? 'rgba(234, 179, 8, 0.6)' :
                          level === 'low' ? 'rgba(239, 68, 68, 0.6)' :
                          'rgba(148, 163, 184, 0.2)';
        dom.visuals.panel.style.boxShadow = `0 0 ${20 * powerRatio}px 6px ${glowColor}`;

        if (power > 0) {
            dom.visuals.panel.classList.add('panel-energized');
            dom.visuals.panelCells.style.background = `linear-gradient(180deg,
                rgba(251, 191, 36, ${0.15 + 0.35 * powerRatio}) 0%,
                rgba(14, 165, 233, ${0.12 + 0.28 * powerRatio}) 100%)`;
        } else {
            dom.visuals.panel.classList.remove('panel-energized');
            dom.visuals.panelCells.style.background = `repeating-linear-gradient(45deg, #0f172a 0, #0f172a 2px, #334155 2px, #334155 4px)`;
        }

        // Power indicator dot
        const dotColors = { off: '#94a3b8', low: '#ef4444', fair: '#eab308', good: '#22c55e' };
        dom.powerIndicator.style.backgroundColor = dotColors[level];
        dom.powerIndicator.style.boxShadow = `0 0 10px ${dotColors[level]}`;

        // Panel shadow (arah mengikuti posisi matahari di layar)
        if (solarAngles.altitude > 1) {
            const altRatio = clamp(solarAngles.altitude / maxAlt, 0, 1);
            const shadowSkew = (50 - sunX) * 0.35;
            const shadowScaleY = 0.5 + altRatio * 0.5;
            dom.visuals.panelShadow.style.opacity = 0.1 + 0.2 * altRatio;
            dom.visuals.panelShadow.style.transform = `skew(${shadowSkew}deg) scaleY(${shadowScaleY})`;
        } else {
            dom.visuals.panelShadow.style.opacity = '0';
        }
    }

    function updateOutputMetrics(power, actualEfficiency, maxPower) {
        const level = powerLevel(power, maxPower);
        dom.outputs.power.textContent = `${power.toFixed(1)} W`;
        dom.outputs.power.className = 'metric-value' + (level === 'off' ? '' : ' ' + level);
        dom.outputs.actualEfficiency.textContent = `${(actualEfficiency * 100).toFixed(1)}%`;
    }

    // Interpolasi warna antara dua warna (hex atau rgb) dengan faktor t [0,1].
    function interpolateColor(c1, c2, t) {
        const parseHex = h => {
            const m = h.match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
            return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
        };
        const parse = c => {
            if (c.startsWith('#')) return parseHex(c);
            const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            return m ? [+m[1], +m[2], +m[3]] : null;
        };
        const a = parse(c1), b = parse(c2);
        if (!a || !b) return c2;
        const rgb = a.map((v, i) => Math.round(v + (b[i] - v) * t));
        return `rgb(${rgb.join(', ')})`;
    }

    function updateFinancials(params, powerData) {
        // Integrasi trapesium: energi = Σ (Pᵢ+Pᵢ₊₁)/2 × Δt (Δt = 0,5 jam)
        let dailyEnergyKWh = 0;
        for (let i = 0; i < powerData.length - 1; i++) {
            dailyEnergyKWh += ((powerData[i] + powerData[i + 1]) / 2) * 0.5;
        }
        dailyEnergyKWh /= 1000;

        dom.outputs.dailyEnergy.textContent = `${dailyEnergyKWh.toFixed(2)} kWh`;

        const monthlySavings = dailyEnergyKWh * 30 * params.rate;
        dom.outputs.savings.textContent = formatIDR(monthlySavings);

        if (monthlySavings > 0 && params.cost > 0) {
            const roiYears = (params.cost / monthlySavings) / 12;
            dom.outputs.roi.textContent = `~ ${roiYears.toFixed(1)} tahun`;
        } else {
            dom.outputs.roi.textContent = 'N/A';
        }

        // Sunrise / sunset
        const { sunrise, sunset } = getSunTimes(params.day);
        if (sunrise != null && sunset != null) {
            dom.outputs.sunTimes.textContent = `${formatTimeHM(sunrise)} / ${formatTimeHM(sunset)}`;
        } else {
            dom.outputs.sunTimes.textContent = 'Tidak terbit';
        }
    }

    // --- CHART FUNCTIONS ---
    function initChart() {
        // Bila CDN Chart.js gagal dimuat, simulasi tetap berjalan tanpa chart
        if (typeof Chart === 'undefined') {
            powerChart = null;
            return;
        }
        const ctx = document.getElementById('power-chart').getContext('2d');
        const labels = [];
        for (let t = 5; t <= 19; t += 0.5) {
            const h = Math.floor(t);
            const m = (t % 1) * 60;
            labels.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
        }

        // Gradient stroke untuk garis chart. Tinggi diambil dari kontainer (sudah pasti
        // 320px dari CSS) karena atribut height canvas masih default sebelum Chart.js me-resize.
        const chartHeight = ctx.canvas.parentElement?.clientHeight || 320;
        const gradient = ctx.createLinearGradient(0, 0, 0, chartHeight);
        gradient.addColorStop(0, 'rgba(14, 165, 233, 0.9)');
        gradient.addColorStop(1, 'rgba(14, 165, 233, 0.35)');

        powerChart = new Chart(ctx, {
            type: 'line',
            data: {
                labels,
                datasets: [{
                    label: 'Produksi Daya (Watt)',
                    data: [],
                    borderColor: gradient,
                    backgroundColor: 'rgba(14, 165, 233, 0.12)',
                    borderWidth: 3,
                    borderCapStyle: 'round',
                    tension: 0.45,
                    fill: true,
                    pointRadius: 0,
                    pointHoverRadius: 6,
                    pointHoverBackgroundColor: '#0ea5e9',
                }],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 700, easing: 'easeOutQuart' },
                scales: {
                    y: {
                        beginAtZero: true,
                        title: { display: true, text: 'Daya (W)', color: '#64748b', font: { size: 12, weight: 600 } },
                        ticks: { color: '#64748b', font: { size: 11 } },
                        grid: { color: 'rgba(148, 163, 184, 0.15)', drawBorder: false },
                    },
                    x: {
                        title: { display: true, text: 'Waktu', color: '#64748b', font: { size: 12, weight: 600 } },
                        ticks: { color: '#64748b', font: { size: 11 } },
                        grid: { display: false },
                    },
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        mode: 'index',
                        intersect: false,
                        backgroundColor: 'rgba(15, 23, 42, 0.85)',
                        titleColor: '#f8fafc',
                        bodyColor: '#cbd5e1',
                        borderColor: 'rgba(14, 165, 233, 0.4)',
                        borderWidth: 1,
                        cornerRadius: 8,
                        padding: { x: 10, y: 8 },
                        callbacks: {
                            label: ctx => `${ctx.parsed.y.toFixed(1)} W`,
                        },
                    },
                },
            },
        });
    }

    function updateChart(powerData) {
        if (!powerChart) return;
        powerChart.data.datasets[0].data = powerData;
        powerChart.update('none');
    }

    // --- STARS BACKGROUND ---
    function initStars() {
        const starsContainer = dom.visuals.stars;
        const starCount = 55;
        for (let i = 0; i < starCount; i++) {
            const star = document.createElement('div');
            star.className = 'star';
            const size = Math.random() * 1.6 + 0.5; // 0.5 – 2.1 px
            star.style.width = `${size}px`;
            star.style.height = `${size}px`;
            star.style.left = `${Math.random() * 100}%`;
            star.style.top = `${Math.random() * 100}%`;
            star.dataset.baseOpacity = (Math.random() * 0.7 + 0.2).toFixed(2);
            star.style.opacity = star.dataset.baseOpacity;
            starsContainer.appendChild(star);
        }
    }

    // --- ANIMATION ---
    function toggleAnimation() {
        if (animationInterval) {
            clearInterval(animationInterval);
            animationInterval = null;
            dom.buttons.animate.textContent = '▶️ Mulai Animasi Harian';
            dom.buttons.animate.className = 'button-primary';
        } else {
            dom.sliders.time.value = 5;
            dom.buttons.animate.textContent = '⏹️ Hentikan Animasi';
            dom.buttons.animate.className = 'button-secondary';
            animationInterval = setInterval(() => {
                let currentTime = parseFloat(dom.sliders.time.value);
                // Langkah 0,5 mengikuti step slider; langkah 0,25 akan dibulatkan browser ke step terdekat
                currentTime += 0.5;
                if (currentTime > 19) {
                    currentTime = 5;
                }
                dom.sliders.time.value = currentTime;
                runFullUpdate();
            }, 90);
        }
    }

    // --- START THE SIMULATION ---
    init();
});
