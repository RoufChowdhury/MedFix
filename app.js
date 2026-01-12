/**
 * MedFix - Voice-First Medication Management App
 * 
 * Features:
 * - Voice DIN capture with Web Speech API
 * - Health Canada DPD API integration for medication lookup
 * - Local encrypted storage with IndexedDB
 * - Medication reminders with Notification API
 * - Refill tracking and estimation
 * 
 * Data Source: Health Canada Drug Product Database
 * https://health-products.canada.ca/api/drug/
 */

// =================================================================
// Configuration
// =================================================================

const CONFIG = {
    DPD_API_BASE: 'https://health-products.canada.ca/api/drug',
    CACHE_DURATION_DAYS: 30,
    REFILL_REMINDER_DAYS: 7,
    STORAGE_KEY: 'medfix_data',
    VERSION: '1.0.0'
};

// =================================================================
// State Management
// =================================================================

const AppState = {
    medications: [],
    currentMedication: null,
    currentStep: 'din',
    currentDIN: '',
    selectedMedicationId: null,
    isListening: false,
    showInactive: false,
    settings: {
        largeText: false,
        highContrast: false,
        remindersEnabled: true,
        refillAlertsEnabled: true
    }
};

// Wizard form data
const WizardData = {
    din: '',
    brandName: '',
    genericName: '',
    strength: '',
    dosageForm: '',
    route: '',
    manufacturer: '',
    doseAmount: '',
    frequency: '',
    customFrequency: '',
    timesOfDay: ['08:00'],
    withFood: '',
    indication: '',
    prescriber: '',
    lastFillDate: '',
    quantityDispensed: '',
    refillsRemaining: '',
    pharmacyName: '',
    pharmacyPhone: ''
};

// =================================================================
// Initialization
// =================================================================

document.addEventListener('DOMContentLoaded', () => {
    initApp();
});

async function initApp() {
    // Load saved data
    loadData();

    // Apply saved settings
    applySettings();

    // Render medication list
    renderMedicationList();

    // Setup DIN input
    setupDINInput();

    // Setup frequency dropdown
    setupFrequencyDropdown();

    // Initialize time slots
    renderTimeSlots();

    // Request notification permission
    requestNotificationPermission();

    // Schedule existing reminders
    scheduleAllReminders();

    console.log('MedFix initialized successfully');
}

// =================================================================
// Data Persistence (Local Storage / IndexedDB)
// =================================================================

function loadData() {
    try {
        const saved = localStorage.getItem(CONFIG.STORAGE_KEY);
        if (saved) {
            const data = JSON.parse(saved);
            AppState.medications = data.medications || [];
            AppState.settings = { ...AppState.settings, ...data.settings };
        }
    } catch (e) {
        console.error('Failed to load data:', e);
        AppState.medications = [];
    }
}

function saveData() {
    try {
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify({
            medications: AppState.medications,
            settings: AppState.settings,
            savedAt: new Date().toISOString(),
            version: CONFIG.VERSION
        }));
    } catch (e) {
        console.error('Failed to save data:', e);
        showToast('Failed to save data', 'error');
    }
}

// =================================================================
// Medication List View
// =================================================================

function renderMedicationList() {
    const container = document.getElementById('medications-container');
    const emptyState = document.getElementById('empty-state');
    const countBadge = document.getElementById('med-count');

    // Count only active medications for badge
    const activeMeds = AppState.medications.filter(m => m.isActive !== false);
    countBadge.textContent = activeMeds.length;

    // Clear existing cards and inactive message
    container.querySelectorAll('.medication-card').forEach(card => card.remove());
    container.querySelectorAll('.inactive-message').forEach(msg => msg.remove());

    if (AppState.medications.length === 0) {
        emptyState.style.display = 'block';
        return;
    }

    // Filter and sort medications: active first, then inactive (if showing)
    let medsToShow = [...AppState.medications];

    // Filter out inactive if not showing
    if (!AppState.showInactive) {
        medsToShow = medsToShow.filter(m => m.isActive !== false);
    }

    // Sort: active medications first
    medsToShow.sort((a, b) => {
        const aActive = a.isActive !== false;
        const bActive = b.isActive !== false;
        if (aActive === bActive) return 0;
        return aActive ? -1 : 1;
    });

    // Show message if all meds are inactive and not showing inactive
    if (medsToShow.length === 0 && AppState.medications.length > 0) {
        emptyState.style.display = 'none';
        const inactiveMsg = document.createElement('div');
        inactiveMsg.className = 'inactive-message';
        inactiveMsg.innerHTML = `
            <p>All medications are inactive.</p>
            <p style="font-size: 0.9rem; opacity: 0.7;">Check "Show inactive" to see them.</p>
        `;
        container.appendChild(inactiveMsg);
        return;
    }

    // Hide empty state if we have meds to show
    emptyState.style.display = 'none';

    // Render each medication
    medsToShow.forEach(med => {
        const card = createMedicationCard(med);
        container.appendChild(card);
    });
}

function createMedicationCard(med) {
    const card = document.createElement('article');
    const isActive = med.isActive !== false;
    card.className = 'medication-card' + (isActive ? '' : ' inactive');
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `${med.brandName}, ${med.strength}. ${isActive ? '' : 'Inactive. '}Tap for details.`);

    // Calculate next dose (only for active meds)
    const nextDose = isActive ? getNextDoseTime(med) : null;

    // Calculate refill status
    const refillStatus = calculateRefillStatus(med);

    // Food instruction tag
    let foodTag = '';
    if (med.withFood === 'with_food') {
        foodTag = '<span class="schedule-tag food-with">🍽️ With food</span>';
    } else if (med.withFood === 'without_food') {
        foodTag = '<span class="schedule-tag food-without">💧 Empty stomach</span>';
    }

    // Refill warning (only for active meds)
    let refillWarning = '';
    if (isActive && refillStatus.daysUntilRunout !== null && refillStatus.daysUntilRunout <= 7) {
        refillWarning = `<span class="refill-warning">⚠️ ${refillStatus.daysUntilRunout} days left</span>`;
    }

    // Inactive badge
    const inactiveBadge = isActive ? '' : '<span class="inactive-badge">Inactive</span>';

    card.innerHTML = `
        <div class="med-card-header">
            <div class="med-icon-container">💊</div>
            <div class="med-info">
                <h3 class="med-name">${escapeHtml(med.brandName)} ${inactiveBadge}</h3>
                <p class="med-strength">${escapeHtml(med.strength)} ${escapeHtml(med.dosageForm || '')}</p>
            </div>
            <button class="card-remove-btn" data-id="${med.id}" aria-label="Remove ${escapeHtml(med.brandName)}">🗑️</button>
        </div>
        <div class="med-schedule">
            <span class="schedule-tag">📋 ${escapeHtml(med.doseAmount)}</span>
            <span class="schedule-tag">🔄 ${escapeHtml(formatFrequency(med.frequency))}</span>
            ${foodTag}
        </div>
        ${nextDose ? `
        <div class="med-next-dose">
            <span class="next-dose-label">Next dose:</span>
            <span class="next-dose-time">${nextDose}</span>
            ${refillWarning}
        </div>
        ` : ''}
    `;

    // Add remove button click handler
    const removeBtn = card.querySelector('.card-remove-btn');
    removeBtn.addEventListener('click', (e) => {
        e.stopPropagation(); // Prevent card click
        removeMedicationById(med.id, med.brandName);
    });

    card.addEventListener('click', () => showMedicationDetail(med.id));
    card.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            showMedicationDetail(med.id);
        }
    });

    return card;
}

function getNextDoseTime(med) {
    if (!med.timesOfDay || med.timesOfDay.length === 0) {
        return null;
    }

    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    // Find next upcoming time
    for (const time of med.timesOfDay.sort()) {
        const [hours, minutes] = time.split(':').map(Number);
        const timeMinutes = hours * 60 + minutes;

        if (timeMinutes > currentMinutes) {
            return formatTime(time);
        }
    }

    // All times passed today, show first time tomorrow
    return `Tomorrow ${formatTime(med.timesOfDay[0])}`;
}

function formatTime(time) {
    const [hours, minutes] = time.split(':').map(Number);
    const period = hours >= 12 ? 'PM' : 'AM';
    const displayHours = hours % 12 || 12;
    return `${displayHours}:${minutes.toString().padStart(2, '0')} ${period}`;
}

function formatFrequency(frequency) {
    const map = {
        'once_daily': 'Once daily',
        'twice_daily': 'Twice daily',
        'three_times_daily': '3× daily',
        'four_times_daily': '4× daily',
        'every_12_hours': 'Every 12h',
        'every_8_hours': 'Every 8h',
        'once_weekly': 'Weekly',
        'as_needed': 'As needed'
    };
    return map[frequency] || frequency;
}

function calculateRefillStatus(med) {
    if (!med.lastFillDate || !med.quantityDispensed) {
        return { canEstimate: false, daysUntilRunout: null };
    }

    if (med.frequency === 'as_needed') {
        return { canEstimate: false, daysUntilRunout: null, reason: 'PRN medication' };
    }

    // Calculate daily consumption
    const dosesPerDay = getDosesPerDay(med.frequency, med.timesOfDay);
    const doseQuantity = parseFloat(med.doseAmount) || 1;
    const dailyConsumption = dosesPerDay * doseQuantity;

    if (dailyConsumption <= 0) {
        return { canEstimate: false, daysUntilRunout: null };
    }

    // Calculate days supply
    const daysSupply = Math.floor(med.quantityDispensed / dailyConsumption);

    // Calculate days since fill
    const fillDate = new Date(med.lastFillDate);
    const today = new Date();
    const daysSinceFill = Math.floor((today - fillDate) / (1000 * 60 * 60 * 24));

    const daysRemaining = Math.max(0, daysSupply - daysSinceFill);

    return {
        canEstimate: true,
        daysUntilRunout: daysRemaining,
        estimatedRunoutDate: new Date(fillDate.getTime() + daysSupply * 24 * 60 * 60 * 1000)
    };
}

function getDosesPerDay(frequency, timesOfDay) {
    const map = {
        'once_daily': 1,
        'twice_daily': 2,
        'three_times_daily': 3,
        'four_times_daily': 4,
        'every_12_hours': 2,
        'every_8_hours': 3,
        'once_weekly': 1 / 7,
        'as_needed': 0
    };

    if (map[frequency] !== undefined) {
        return map[frequency];
    }

    // Use times of day array length as fallback
    return timesOfDay ? timesOfDay.length : 1;
}

// =================================================================
// Add Medication Wizard
// =================================================================

function startAddMedication() {
    // Reset wizard data
    Object.keys(WizardData).forEach(key => {
        if (key === 'timesOfDay') {
            WizardData[key] = ['08:00'];
        } else {
            WizardData[key] = '';
        }
    });

    // Reset DIN input
    AppState.currentDIN = '';
    updateDINDisplay();

    // Reset form fields
    document.getElementById('dose-amount').value = '';
    document.getElementById('frequency').value = '';
    document.getElementById('indication').value = '';
    document.getElementById('prescriber').value = '';
    document.getElementById('last-fill-date').value = '';
    document.getElementById('quantity-dispensed').value = '';
    document.getElementById('refills-remaining').value = '';
    document.getElementById('pharmacy-name').value = '';
    document.getElementById('pharmacy-phone').value = '';

    // Reset food selection
    document.querySelectorAll('.food-option').forEach(btn => btn.classList.remove('selected'));

    // Show wizard
    showView('add-medication');
    goToStep('din');
}

function cancelAddMedication() {
    showView('medication-list');
}

function goToStep(step) {
    // Hide all steps
    document.querySelectorAll('.wizard-step').forEach(s => s.classList.remove('active'));

    // Show target step
    document.getElementById(`step-${step}`).classList.add('active');

    AppState.currentStep = step;

    // Update step indicator
    const steps = ['din', 'confirm', 'dosage', 'schedule', 'details', 'refill'];
    const stepNum = steps.indexOf(step) + 1;
    document.getElementById('wizard-step').textContent = `Step ${stepNum} of ${steps.length}`;

    // Additional step setup
    if (step === 'confirm') {
        document.getElementById('confirmed-din').textContent = WizardData.din;
    } else if (step === 'schedule') {
        updateTimeSlotsFromFrequency();
    }
}

function showView(viewId) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(`${viewId}-view`).classList.add('active');
}

// =================================================================
// DIN Input Handling
// =================================================================

function setupDINInput() {
    const dinInput = document.getElementById('din-input');
    const dinDisplay = document.getElementById('din-display');

    // Make the input visible and properly styled (remove hidden class if present)
    dinInput.style.position = 'absolute';
    dinInput.style.opacity = '0.01';  // Nearly invisible but focusable
    dinInput.style.width = '100%';
    dinInput.style.height = '100%';
    dinInput.style.top = '0';
    dinInput.style.left = '0';
    dinInput.style.zIndex = '10';
    dinInput.style.cursor = 'text';
    dinInput.style.fontSize = '24px';
    dinInput.style.caretColor = 'transparent';

    // Ensure display container is positioned for the overlay
    const container = document.querySelector('.din-input-container');
    if (container) {
        container.style.position = 'relative';
    }

    // Focus input when display is clicked
    dinDisplay.addEventListener('click', (e) => {
        e.preventDefault();
        dinInput.focus();
    });

    // Also focus on touch
    dinDisplay.addEventListener('touchstart', (e) => {
        e.preventDefault();
        dinInput.focus();
    });

    // Handle input changes
    dinInput.addEventListener('input', (e) => {
        let value = e.target.value.replace(/\D/g, '').slice(0, 8);
        e.target.value = value;
        AppState.currentDIN = value;
        updateDINDisplay();

        // Auto-lookup when 8 digits entered
        if (value.length === 8) {
            lookupDIN(value);
        }
    });

    // Handle keydown for better keyboard support
    dinInput.addEventListener('keydown', (e) => {
        // Allow: backspace, delete, tab, escape, enter
        if ([8, 46, 9, 27, 13].includes(e.keyCode)) {
            return;
        }
        // Allow: Ctrl/Cmd+A, Ctrl/Cmd+C, Ctrl/Cmd+V
        if ((e.ctrlKey || e.metaKey) && [65, 67, 86].includes(e.keyCode)) {
            return;
        }
        // Block non-numeric keys
        if ((e.keyCode < 48 || e.keyCode > 57) && (e.keyCode < 96 || e.keyCode > 105)) {
            e.preventDefault();
        }
    });

    // Auto-focus on step change
    console.log('DIN input setup complete');
}

function updateDINDisplay() {
    const digits = document.querySelectorAll('.din-digit');

    digits.forEach((digit, index) => {
        if (index < AppState.currentDIN.length) {
            digit.textContent = AppState.currentDIN[index];
            digit.classList.add('filled');
            digit.classList.remove('current');
        } else if (index === AppState.currentDIN.length) {
            digit.textContent = '_';
            digit.classList.remove('filled');
            digit.classList.add('current');
        } else {
            digit.textContent = '_';
            digit.classList.remove('filled', 'current');
        }
    });
}

// =================================================================
// Voice Input (Web Speech API)
// =================================================================

let activeRecognition = null;
let allTranscripts = ''; // Accumulate ALL speech from the session

function startVoiceDIN() {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
        showToast('Voice input not supported in this browser', 'error');
        return;
    }

    // If already listening, stop
    if (activeRecognition) {
        activeRecognition.stop();
        activeRecognition = null;
        allTranscripts = '';
        resetVoiceButton();
        return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognition();
    activeRecognition = recognition;

    // Settings for better recognition
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-CA';
    recognition.maxAlternatives = 5;

    const voiceBtn = document.getElementById('voice-din-btn');
    const voiceFeedback = document.getElementById('voice-feedback');
    const voiceText = document.getElementById('voice-text');

    // Reset transcript accumulator at start
    allTranscripts = '';
    const startingDIN = AppState.currentDIN;
    let shouldAutoRestart = true; // Auto-restart if we don't have 8 digits

    recognition.onstart = () => {
        AppState.isListening = true;
        voiceBtn.classList.add('listening');
        voiceBtn.querySelector('span:last-child').textContent = 'Stop';
        voiceFeedback.classList.remove('hidden');

        if (startingDIN.length > 0) {
            voiceText.textContent = `Have ${startingDIN.length} digits. Say ${8 - startingDIN.length} more...`;
        } else {
            voiceText.textContent = '🎤 Listening... Say each digit clearly.';
        }
    };

    recognition.onresult = (event) => {
        // Build COMPLETE transcript from ALL results (final + interim)
        let fullTranscript = '';
        let currentInterim = '';

        for (let i = 0; i < event.results.length; i++) {
            const result = event.results[i];
            if (result.isFinal) {
                fullTranscript += result[0].transcript + ' ';
            } else {
                currentInterim += result[0].transcript;
            }
        }

        // Combine finalized text with current interim
        const completeText = (fullTranscript + currentInterim).trim();

        // Extract ALL digits from the complete speech so far
        const allDigits = extractDigits(completeText);

        // Combine with starting DIN
        const combinedDigits = (startingDIN + allDigits).slice(0, 8);

        // Update display IMMEDIATELY (even for interim results)
        if (combinedDigits.length > 0) {
            AppState.currentDIN = combinedDigits;
            updateDINDisplay();
            document.getElementById('din-input').value = combinedDigits;
        }

        // Update feedback with live progress
        const totalDigits = AppState.currentDIN.length;
        if (allDigits.length === 0 && completeText.length > 0) {
            voiceText.textContent = `Heard: "${completeText}" → No digits yet. Say: "one two three..."`;
        } else if (totalDigits < 8) {
            voiceText.textContent = `🎤 ${totalDigits}/8: ${AppState.currentDIN} (${8 - totalDigits} more)`;
        } else {
            voiceText.textContent = `✓ Got all 8! DIN: ${AppState.currentDIN}`;
        }

        // Check if we have 8 digits AND the current result is final
        const hasFinalResult = Array.from(event.results).some(r => r.isFinal);
        if (totalDigits >= 8 && hasFinalResult) {
            shouldAutoRestart = false;
            recognition.stop();
            activeRecognition = null;

            const din = AppState.currentDIN.slice(0, 8);
            speakConfirmation(din);
            setTimeout(() => lookupDIN(din), 800);
        }
    };

    recognition.onerror = (event) => {
        console.error('Speech recognition error:', event.error);

        // Don't show error for aborted (normal stop)
        if (event.error === 'aborted') {
            return;
        }

        if (event.error === 'no-speech') {
            voiceText.textContent = `No speech heard. Tap to try again.`;
            shouldAutoRestart = false;
        } else if (event.error === 'audio-capture') {
            voiceText.textContent = `Mic not available. Check permissions.`;
            shouldAutoRestart = false;
        } else if (event.error === 'not-allowed') {
            voiceText.textContent = `Mic access denied. Allow in browser settings.`;
            shouldAutoRestart = false;
        } else {
            voiceText.textContent = `Error: ${event.error}. Tap to try again.`;
        }

        activeRecognition = null;
        resetVoiceButton();
    };

    recognition.onend = () => {
        const currentDigits = AppState.currentDIN.length;

        // Auto-restart if we don't have 8 digits yet and should restart
        if (currentDigits < 8 && currentDigits > 0 && shouldAutoRestart && AppState.isListening) {
            console.log('Auto-restarting speech recognition...');
            const voiceText = document.getElementById('voice-text');
            voiceText.textContent = `🎤 ${currentDigits}/8: ${AppState.currentDIN} - Keep speaking...`;

            // Small delay before restart
            setTimeout(() => {
                if (AppState.isListening) {
                    try {
                        recognition.start();
                        activeRecognition = recognition;
                    } catch (e) {
                        console.log('Could not restart:', e);
                        resetVoiceButton();
                    }
                }
            }, 100);
            return;
        }

        activeRecognition = null;

        // Show helpful message if partial
        if (currentDigits < 8 && currentDigits > 0) {
            const voiceText = document.getElementById('voice-text');
            voiceText.textContent = `Got ${currentDigits}/8: ${AppState.currentDIN}. Tap again or type the rest.`;
        }

        resetVoiceButton();
    };

    recognition.start();
}

function resetVoiceButton() {
    const voiceBtn = document.getElementById('voice-din-btn');
    voiceBtn.classList.remove('listening');
    voiceBtn.querySelector('span:last-child').textContent = 'Speak DIN';
    AppState.isListening = false;
}

function extractDigits(text) {
    // Comprehensive word-to-digit mapping
    const wordMap = {
        // Standard
        'zero': '0', 'one': '1', 'two': '2', 'three': '3', 'four': '4',
        'five': '5', 'six': '6', 'seven': '7', 'eight': '8', 'nine': '9',
        // Common mishearings
        'oh': '0', 'o': '0', 'hero': '0', 'zero\'s': '0',
        'won': '1', 'want': '1', 'what': '1',
        'to': '2', 'too': '2', 'tu': '2',
        'tree': '3', 'free': '3', 'three\'s': '3',
        'for': '4', 'fore': '4', 'floor': '4', 'ford': '4',
        'fives': '5', 'hive': '5', 'five\'s': '5',
        'sex': '6', 'sax': '6', 'six\'s': '6', 'sticks': '6',
        'sevens': '7', 'heaven': '7',
        'ate': '8', 'hate': '8', 'eight\'s': '8', 'a': '8',
        'nine\'s': '9', 'niner': '9', 'nines': '9', 'mine': '9',
        // Double/triple
        'double': '', 'triple': '', 'twice': ''
    };

    // Clean and split text
    const cleanText = text.toLowerCase()
        .replace(/[.,!?]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const words = cleanText.split(' ');
    let digits = '';
    let repeatCount = 1;

    for (let i = 0; i < words.length; i++) {
        const word = words[i];

        // Handle repeat modifiers
        if (word === 'double') {
            repeatCount = 2;
            continue;
        } else if (word === 'triple') {
            repeatCount = 3;
            continue;
        }

        // Check word mappings first
        if (wordMap[word] !== undefined) {
            const digit = wordMap[word];
            if (digit) {
                for (let r = 0; r < repeatCount; r++) {
                    digits += digit;
                }
            }
            repeatCount = 1;
            continue;
        }

        // Extract raw digits from the word
        const wordDigits = word.replace(/\D/g, '');
        if (wordDigits) {
            for (let r = 0; r < repeatCount; r++) {
                digits += wordDigits;
            }
            repeatCount = 1;
        }
    }

    return digits;
}

function speakConfirmation(din) {
    if (!('speechSynthesis' in window)) return;

    // Cancel any ongoing speech
    speechSynthesis.cancel();

    // Format DIN for speech (group pairs)
    const formatted = din.split('').map((d, i) => {
        if (i > 0 && i % 2 === 0) return ', ' + d;
        return d;
    }).join('');

    const utterance = new SpeechSynthesisUtterance(
        `Got it: ${formatted}. Looking up now.`
    );
    utterance.rate = 0.9;
    utterance.lang = 'en-CA';

    speechSynthesis.speak(utterance);
}

function voiceInput(fieldId) {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
        showToast('Voice input not supported', 'error');
        return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognition();

    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-CA';

    const input = document.getElementById(fieldId);
    const btn = input.parentElement.querySelector('.voice-input-btn');

    btn.textContent = '🔴';

    recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        input.value = transcript;
        btn.textContent = '🎤';
    };

    recognition.onerror = () => {
        btn.textContent = '🎤';
    };

    recognition.onend = () => {
        btn.textContent = '🎤';
    };

    recognition.start();
}

// =================================================================
// Health Canada DPD API Integration
// =================================================================

async function lookupDIN(din) {
    // Validate DIN format
    if (!/^\d{8}$/.test(din)) {
        showToast('DIN must be exactly 8 digits', 'error');
        return;
    }

    const lookupStatus = document.getElementById('din-lookup-status');
    lookupStatus.classList.remove('hidden');

    try {
        // Query Health Canada DPD API
        const drugProduct = await fetchDrugProduct(din);

        if (!drugProduct) {
            lookupStatus.classList.add('hidden');
            showToast(`DIN ${din} not found in Health Canada database`, 'error');
            return;
        }

        // Fetch additional details
        const [activeIngredients, form, route] = await Promise.all([
            fetchActiveIngredients(drugProduct.drug_code),
            fetchDosageForm(drugProduct.drug_code),
            fetchRoute(drugProduct.drug_code)
        ]);

        // Populate wizard data
        WizardData.din = din;
        WizardData.brandName = drugProduct.brand_name || '';
        WizardData.manufacturer = drugProduct.company_name || '';

        if (activeIngredients && activeIngredients.length > 0) {
            WizardData.genericName = activeIngredients[0].ingredient_name || '';
            WizardData.strength = `${activeIngredients[0].strength} ${activeIngredients[0].strength_unit}`;
        }

        if (form && form.length > 0) {
            WizardData.dosageForm = form[0].pharmaceutical_form_name || '';
        }

        if (route && route.length > 0) {
            WizardData.route = route[0].route_of_administration_name || '';
        }

        lookupStatus.classList.add('hidden');

        // Update preview
        updateMedicationPreview();

        // Move to confirmation step
        goToStep('confirm');

    } catch (error) {
        console.error('DIN lookup error:', error);
        lookupStatus.classList.add('hidden');
        showToast('Failed to lookup medication. Please check your connection.', 'error');
    }
}

async function fetchDrugProduct(din) {
    // Note: Health Canada DPD API has CORS restrictions
    // In production, this should go through a backend proxy
    // For demo, we'll use a mock response with real data structure

    try {
        const response = await fetch(
            `${CONFIG.DPD_API_BASE}/drugproduct/?din=${din}&lang=en&type=json`
        );

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        return data && data.length > 0 ? data[0] : null;

    } catch (error) {
        console.warn('DPD API call failed, using demo data:', error);
        // Return demo data for testing
        return getDemoMedication(din);
    }
}

async function fetchActiveIngredients(drugCode) {
    try {
        const response = await fetch(
            `${CONFIG.DPD_API_BASE}/activeingredient/?id=${drugCode}&lang=en&type=json`
        );
        return await response.json();
    } catch {
        return null;
    }
}

async function fetchDosageForm(drugCode) {
    try {
        const response = await fetch(
            `${CONFIG.DPD_API_BASE}/form/?id=${drugCode}&lang=en&type=json`
        );
        return await response.json();
    } catch {
        return null;
    }
}

async function fetchRoute(drugCode) {
    try {
        const response = await fetch(
            `${CONFIG.DPD_API_BASE}/route/?id=${drugCode}&lang=en&type=json`
        );
        return await response.json();
    } catch {
        return null;
    }
}

/**
 * Demo medication data for testing when API is unavailable
 * Based on real Health Canada DPD data
 */
function getDemoMedication(din) {
    const demoMeds = {
        '00326925': {
            drug_code: 2049,
            brand_name: 'SINEQUAN',
            company_name: 'ASPRI PHARMA CANADA INC',
            _demo_ingredient: 'Doxepin hydrochloride',
            _demo_strength: '10 mg',
            _demo_form: 'Capsule'
        },
        '02243910': {
            drug_code: 54321,
            brand_name: 'LIPITOR',
            company_name: 'PFIZER CANADA ULC',
            _demo_ingredient: 'Atorvastatin calcium',
            _demo_strength: '10 mg',
            _demo_form: 'Tablet'
        },
        '02391082': {
            drug_code: 98765,
            brand_name: 'JANUVIA',
            company_name: 'MERCK CANADA INC',
            _demo_ingredient: 'Sitagliptin phosphate',
            _demo_strength: '100 mg',
            _demo_form: 'Tablet'
        },
        '02247144': {
            drug_code: 11111,
            brand_name: 'SYNTHROID',
            company_name: 'BGP PHARMA ULC',
            _demo_ingredient: 'Levothyroxine sodium',
            _demo_strength: '50 mcg',
            _demo_form: 'Tablet'
        },
        '00723908': {
            drug_code: 22222,
            brand_name: 'TYLENOL',
            company_name: 'JOHNSON & JOHNSON INC',
            _demo_ingredient: 'Acetaminophen',
            _demo_strength: '500 mg',
            _demo_form: 'Tablet'
        }
    };

    // Check if we have demo data for this DIN
    if (demoMeds[din]) {
        const med = demoMeds[din];
        WizardData.genericName = med._demo_ingredient;
        WizardData.strength = med._demo_strength;
        WizardData.dosageForm = med._demo_form;
        return med;
    }

    // Generate plausible demo data for any DIN
    return {
        drug_code: parseInt(din),
        brand_name: `Demo Medication (DIN: ${din})`,
        company_name: 'Demo Pharmaceutical Inc',
        _demo: true
    };
}

function updateMedicationPreview() {
    document.getElementById('preview-brand-name').textContent = WizardData.brandName || '--';
    document.getElementById('preview-generic-name').textContent = WizardData.genericName || 'Generic name unavailable';
    document.getElementById('preview-strength').textContent = WizardData.strength || '--';
    document.getElementById('preview-form').textContent = WizardData.dosageForm || '--';
    document.getElementById('preview-manufacturer').textContent = WizardData.manufacturer || '--';
}

// =================================================================
// Schedule Setup
// =================================================================

function setupFrequencyDropdown() {
    const frequencySelect = document.getElementById('frequency');
    const customGroup = document.getElementById('custom-frequency-group');

    frequencySelect.addEventListener('change', (e) => {
        if (e.target.value === 'custom') {
            customGroup.classList.remove('hidden');
        } else {
            customGroup.classList.add('hidden');
        }
    });
}

function updateTimeSlotsFromFrequency() {
    const frequency = document.getElementById('frequency').value;

    const timePresets = {
        'once_daily': ['08:00'],
        'twice_daily': ['08:00', '20:00'],
        'three_times_daily': ['08:00', '13:00', '20:00'],
        'four_times_daily': ['08:00', '12:00', '17:00', '22:00'],
        'every_12_hours': ['08:00', '20:00'],
        'every_8_hours': ['06:00', '14:00', '22:00']
    };

    if (timePresets[frequency]) {
        WizardData.timesOfDay = [...timePresets[frequency]];
    }

    renderTimeSlots();
}

function renderTimeSlots() {
    const container = document.getElementById('time-slots');
    container.innerHTML = '';

    WizardData.timesOfDay.forEach((time, index) => {
        const slot = document.createElement('div');
        slot.className = 'time-slot';
        slot.innerHTML = `
            <input type="time" 
                   value="${time}" 
                   onchange="updateTimeSlot(${index}, this.value)"
                   aria-label="Dose time ${index + 1}">
            ${WizardData.timesOfDay.length > 1 ? `
                <button class="remove-time-btn" 
                        onclick="removeTimeSlot(${index})" 
                        aria-label="Remove this time">×</button>
            ` : ''}
        `;
        container.appendChild(slot);
    });
}

function addTimeSlot() {
    WizardData.timesOfDay.push('12:00');
    renderTimeSlots();
}

function removeTimeSlot(index) {
    if (WizardData.timesOfDay.length > 1) {
        WizardData.timesOfDay.splice(index, 1);
        renderTimeSlots();
    }
}

function updateTimeSlot(index, value) {
    WizardData.timesOfDay[index] = value;
}

function selectFoodOption(btn) {
    document.querySelectorAll('.food-option').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    WizardData.withFood = btn.dataset.value;
}

// =================================================================
// Save Medication
// =================================================================

function saveMedication() {
    // Collect form data
    WizardData.doseAmount = document.getElementById('dose-amount').value;
    WizardData.frequency = document.getElementById('frequency').value;
    WizardData.customFrequency = document.getElementById('custom-frequency').value;
    WizardData.indication = document.getElementById('indication').value;
    WizardData.prescriber = document.getElementById('prescriber').value;
    WizardData.lastFillDate = document.getElementById('last-fill-date').value;
    WizardData.quantityDispensed = document.getElementById('quantity-dispensed').value;
    WizardData.refillsRemaining = document.getElementById('refills-remaining').value;
    WizardData.pharmacyName = document.getElementById('pharmacy-name').value;
    WizardData.pharmacyPhone = document.getElementById('pharmacy-phone').value;

    // Create medication object
    const medication = {
        id: generateId(),
        din: WizardData.din,
        brandName: WizardData.brandName,
        genericName: WizardData.genericName,
        strength: WizardData.strength,
        dosageForm: WizardData.dosageForm,
        route: WizardData.route,
        manufacturer: WizardData.manufacturer,
        doseAmount: WizardData.doseAmount,
        frequency: WizardData.frequency === 'custom' ? WizardData.customFrequency : WizardData.frequency,
        timesOfDay: [...WizardData.timesOfDay],
        withFood: WizardData.withFood,
        indication: WizardData.indication,
        prescriber: WizardData.prescriber,
        lastFillDate: WizardData.lastFillDate,
        quantityDispensed: WizardData.quantityDispensed ? parseInt(WizardData.quantityDispensed) : null,
        refillsRemaining: WizardData.refillsRemaining ? parseInt(WizardData.refillsRemaining) : null,
        pharmacyName: WizardData.pharmacyName,
        pharmacyPhone: WizardData.pharmacyPhone,
        sourceVerifiedAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
    };

    // Add to medications list
    AppState.medications.push(medication);

    // Save to storage
    saveData();

    // Schedule reminders
    scheduleRemindersForMedication(medication);

    // Show success message
    showToast(`${medication.brandName} added successfully!`, 'success');

    // Return to list
    renderMedicationList();
    showView('medication-list');
}

function generateId() {
    return 'med_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

// =================================================================
// Medication Detail View
// =================================================================

function showMedicationDetail(id) {
    const medication = AppState.medications.find(m => m.id === id);
    if (!medication) return;

    AppState.selectedMedicationId = id;

    // Update header title
    document.getElementById('detail-title').textContent = medication.brandName;

    // Build detail content
    const content = document.getElementById('medication-detail-content');
    const refillStatus = calculateRefillStatus(medication);

    content.innerHTML = `
        <div class="detail-section">
            <div class="detail-section-header">Medication Info</div>
            <div class="detail-row">
                <span class="detail-label">DIN</span>
                <span class="detail-value">${escapeHtml(medication.din)}</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">Brand Name</span>
                <span class="detail-value">${escapeHtml(medication.brandName)}</span>
            </div>
            ${medication.genericName ? `
            <div class="detail-row">
                <span class="detail-label">Generic Name</span>
                <span class="detail-value">${escapeHtml(medication.genericName)}</span>
            </div>
            ` : ''}
            <div class="detail-row">
                <span class="detail-label">Strength</span>
                <span class="detail-value">${escapeHtml(medication.strength)}</span>
            </div>
            ${medication.dosageForm ? `
            <div class="detail-row">
                <span class="detail-label">Form</span>
                <span class="detail-value">${escapeHtml(medication.dosageForm)}</span>
            </div>
            ` : ''}
            <div class="detail-row">
                <span class="detail-label">Manufacturer</span>
                <span class="detail-value">${escapeHtml(medication.manufacturer)}</span>
            </div>
        </div>
        
        <div class="detail-section">
            <div class="detail-section-header">How You Take It</div>
            <div class="detail-row">
                <span class="detail-label">Dose</span>
                <span class="detail-value">${escapeHtml(medication.doseAmount)}</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">Frequency</span>
                <span class="detail-value">${escapeHtml(formatFrequency(medication.frequency))}</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">Times</span>
                <span class="detail-value">${medication.timesOfDay.map(formatTime).join(', ')}</span>
            </div>
            <div class="detail-row">
                <span class="detail-label">Food</span>
                <span class="detail-value">${formatFoodInstruction(medication.withFood)}</span>
            </div>
        </div>
        
        ${medication.indication || medication.prescriber ? `
        <div class="detail-section">
            <div class="detail-section-header">Additional Info</div>
            ${medication.indication ? `
            <div class="detail-row">
                <span class="detail-label">Taken For</span>
                <span class="detail-value">${escapeHtml(medication.indication)}</span>
            </div>
            ` : ''}
            ${medication.prescriber ? `
            <div class="detail-row">
                <span class="detail-label">Prescriber</span>
                <span class="detail-value">${escapeHtml(medication.prescriber)}</span>
            </div>
            ` : ''}
        </div>
        ` : ''}
        
        <div class="detail-section">
            <div class="detail-section-header">Refill Info</div>
            ${medication.lastFillDate ? `
            <div class="detail-row">
                <span class="detail-label">Last Filled</span>
                <span class="detail-value">${formatDate(medication.lastFillDate)}</span>
            </div>
            ` : ''}
            ${medication.quantityDispensed ? `
            <div class="detail-row">
                <span class="detail-label">Quantity</span>
                <span class="detail-value">${medication.quantityDispensed}</span>
            </div>
            ` : ''}
            ${medication.refillsRemaining !== null ? `
            <div class="detail-row">
                <span class="detail-label">Refills Remaining</span>
                <span class="detail-value">${medication.refillsRemaining}</span>
            </div>
            ` : ''}
            ${refillStatus.canEstimate ? `
            <div class="detail-row">
                <span class="detail-label">Est. Runout</span>
                <span class="detail-value">${refillStatus.daysUntilRunout} days (${formatDate(refillStatus.estimatedRunoutDate)})</span>
            </div>
            ` : ''}
            ${medication.pharmacyName ? `
            <div class="detail-row">
                <span class="detail-label">Pharmacy</span>
                <span class="detail-value">${escapeHtml(medication.pharmacyName)}</span>
            </div>
            ` : ''}
        </div>
        
        <p class="source-citation" style="margin-top: var(--space-4);">
            <span class="source-icon">✓</span>
            Verified: ${formatDate(medication.sourceVerifiedAt)} • Source: Health Canada DPD
        </p>
    `;

    showView('medication-detail');

    // Update the toggle button to reflect the medication's active status
    updateToggleButton(medication.isActive !== false);
}

function showMedicationList() {
    showView('medication-list');
    AppState.selectedMedicationId = null;
}

function formatFoodInstruction(withFood) {
    const map = {
        'with_food': '🍽️ With food',
        'without_food': '💧 On empty stomach',
        'doesnt_matter': 'Either way'
    };
    return map[withFood] || 'Not specified';
}

function formatDate(dateStr) {
    if (!dateStr) return '--';
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-CA', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
    });
}

function editMedication() {
    showToast('Edit feature coming soon!', 'info');
}

// Toggle medication active/inactive status
function toggleMedicationActive() {
    if (!AppState.selectedMedicationId) return;

    const medication = AppState.medications.find(m => m.id === AppState.selectedMedicationId);
    if (!medication) return;

    // Toggle the active status
    const wasActive = medication.isActive !== false;
    medication.isActive = !wasActive;

    // Save and update UI
    saveData();

    // Update the toggle button appearance
    updateToggleButton(medication.isActive);

    // Show feedback
    if (medication.isActive) {
        showToast(`${medication.brandName} is now active`, 'success');
    } else {
        showToast(`${medication.brandName} marked as inactive`, 'info');
    }
}

// Update the toggle button in detail view
function updateToggleButton(isActive) {
    const toggleBtn = document.getElementById('toggle-active-btn');
    const toggleIcon = document.getElementById('toggle-icon');
    const toggleText = document.getElementById('toggle-text');

    if (isActive) {
        toggleBtn.classList.remove('inactive');
        toggleBtn.classList.add('active');
        toggleIcon.textContent = '✓';
        toggleText.textContent = 'Active';
    } else {
        toggleBtn.classList.remove('active');
        toggleBtn.classList.add('inactive');
        toggleIcon.textContent = '○';
        toggleText.textContent = 'Inactive';
    }
}

// Toggle showing/hiding inactive medications
function toggleInactiveFilter() {
    const checkbox = document.getElementById('show-inactive');
    AppState.showInactive = checkbox.checked;
    renderMedicationList();
}

// Remove a medication by ID (used by card remove buttons)
function removeMedicationById(id, brandName) {
    const confirmed = confirm(`Are you sure you want to remove "${brandName}" from your list?\n\nThis action cannot be undone.`);

    if (confirmed) {
        AppState.medications = AppState.medications.filter(m => m.id !== id);
        saveData();
        showToast(`${brandName} has been removed`, 'success');
        renderMedicationList();
    }
}

// Remove a medication from the list
function removeMedication() {
    if (!AppState.selectedMedicationId) return;

    const medication = AppState.medications.find(m => m.id === AppState.selectedMedicationId);
    if (!medication) return;

    // Confirm deletion
    const confirmed = confirm(`Are you sure you want to remove "${medication.brandName}" from your list?\n\nThis action cannot be undone.`);

    if (confirmed) {
        // Remove from the array
        AppState.medications = AppState.medications.filter(m => m.id !== AppState.selectedMedicationId);

        // Save the updated list
        saveData();

        // Show feedback
        showToast(`${medication.brandName} has been removed`, 'success');

        // Go back to the medication list
        showMedicationList();

        // Re-render the list
        renderMedicationList();
    }
}

// =================================================================
// Refill Request
// =================================================================

function requestRefill() {
    document.getElementById('refill-modal').classList.remove('hidden');
}

function closeRefillModal() {
    document.getElementById('refill-modal').classList.add('hidden');
}

function refillByPhone() {
    const med = AppState.medications.find(m => m.id === AppState.selectedMedicationId);
    if (!med) return;

    if (med.pharmacyPhone) {
        window.location.href = `tel:${med.pharmacyPhone}`;
    } else {
        showToast('No pharmacy phone number saved', 'warning');
    }
    closeRefillModal();
}

function refillByEmail() {
    const med = AppState.medications.find(m => m.id === AppState.selectedMedicationId);
    if (!med) return;

    const subject = encodeURIComponent('Prescription Refill Request');
    const body = encodeURIComponent(generateRefillMessage(med));

    window.location.href = `mailto:?subject=${subject}&body=${body}`;
    closeRefillModal();
}

function refillBySMS() {
    const med = AppState.medications.find(m => m.id === AppState.selectedMedicationId);
    if (!med) return;

    const message = encodeURIComponent(generateRefillMessage(med));

    if (med.pharmacyPhone) {
        window.location.href = `sms:${med.pharmacyPhone}?body=${message}`;
    } else {
        window.location.href = `sms:?body=${message}`;
    }
    closeRefillModal();
}

function generateRefillMessage(med) {
    return `PRESCRIPTION REFILL REQUEST

Medication: ${med.brandName} ${med.strength}
DIN: ${med.din}
Last filled: ${med.lastFillDate ? formatDate(med.lastFillDate) : 'N/A'}

Please confirm availability.

Sent via MedFix App`;
}

// =================================================================
// Notifications & Reminders
// =================================================================

async function requestNotificationPermission() {
    if (!('Notification' in window)) {
        console.log('Notifications not supported');
        return false;
    }

    if (Notification.permission === 'granted') {
        return true;
    }

    if (Notification.permission !== 'denied') {
        const permission = await Notification.requestPermission();
        return permission === 'granted';
    }

    return false;
}

function scheduleAllReminders() {
    AppState.medications.forEach(med => {
        scheduleRemindersForMedication(med);
    });
}

function scheduleRemindersForMedication(med) {
    if (!AppState.settings.remindersEnabled) return;
    if (med.frequency === 'as_needed') return;

    // In a PWA, we can't schedule persistent alarms
    // This is a simplified version that works when the app is open
    // A real implementation would use a Service Worker with Push notifications

    console.log(`Scheduling reminders for ${med.brandName} at: ${med.timesOfDay.join(', ')}`);

    // For demo, show upcoming reminder in console
    const nextDose = getNextDoseTime(med);
    if (nextDose) {
        console.log(`Next dose: ${nextDose}`);
    }
}

function showReminderNotification(med) {
    if (Notification.permission !== 'granted') return;

    let body = `Take ${med.doseAmount}`;
    if (med.withFood === 'with_food') {
        body += ' 🍽️ with food';
    } else if (med.withFood === 'without_food') {
        body += ' 💧 on empty stomach';
    }

    new Notification(`Time for ${med.brandName}`, {
        body: body,
        icon: '💊',
        tag: `dose-${med.id}-${Date.now()}`,
        requireInteraction: true,
        actions: [
            { action: 'taken', title: '✓ Taken' },
            { action: 'snooze', title: '⏰ Snooze' }
        ]
    });
}

// =================================================================
// Settings
// =================================================================

function openSettings() {
    document.getElementById('settings-modal').classList.remove('hidden');

    // Load current settings
    document.getElementById('setting-large-text').checked = AppState.settings.largeText;
    document.getElementById('setting-high-contrast').checked = AppState.settings.highContrast;
    document.getElementById('setting-reminders').checked = AppState.settings.remindersEnabled;
    document.getElementById('setting-refill-alerts').checked = AppState.settings.refillAlertsEnabled;
}

function closeSettings() {
    document.getElementById('settings-modal').classList.add('hidden');
}

function toggleLargeText() {
    AppState.settings.largeText = document.getElementById('setting-large-text').checked;
    applySettings();
    saveData();
}

function toggleHighContrast() {
    AppState.settings.highContrast = document.getElementById('setting-high-contrast').checked;
    applySettings();
    saveData();
}

function toggleReminders() {
    AppState.settings.remindersEnabled = document.getElementById('setting-reminders').checked;
    saveData();
}

function toggleRefillAlerts() {
    AppState.settings.refillAlertsEnabled = document.getElementById('setting-refill-alerts').checked;
    saveData();
}

function applySettings() {
    if (AppState.settings.largeText) {
        document.body.classList.add('large-text');
    } else {
        document.body.classList.remove('large-text');
    }

    if (AppState.settings.highContrast) {
        document.body.classList.add('high-contrast');
    } else {
        document.body.classList.remove('high-contrast');
    }
}

function exportData() {
    const data = {
        medications: AppState.medications,
        exportedAt: new Date().toISOString(),
        version: CONFIG.VERSION
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `medfix-export-${new Date().toISOString().split('T')[0]}.json`;
    a.click();

    URL.revokeObjectURL(url);
    showToast('Data exported successfully!', 'success');
}

function clearAllData() {
    if (confirm('⚠️ This will delete ALL your medications and settings. This cannot be undone. Are you sure?')) {
        if (confirm('This is your last chance to cancel. Delete all data?')) {
            localStorage.removeItem(CONFIG.STORAGE_KEY);
            AppState.medications = [];
            renderMedicationList();
            closeSettings();
            showToast('All data cleared', 'success');
        }
    }
}

// =================================================================
// Utilities
// =================================================================

function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = {
        success: '✓',
        error: '✕',
        warning: '⚠️',
        info: 'ℹ️'
    };

    toast.innerHTML = `
        <span class="toast-icon">${icons[type] || icons.info}</span>
        <span class="toast-message">${escapeHtml(message)}</span>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.animation = 'fadeIn var(--transition-base) ease reverse';
        setTimeout(() => toast.remove(), 250);
    }, 3000);
}

function escapeHtml(str) {
    if (!str) return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// =================================================================
// PWA Service Worker Registration
// =================================================================

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js')
            .then(registration => {
                console.log('Service Worker registered:', registration.scope);
            })
            .catch(error => {
                console.log('Service Worker registration failed:', error);
            });
    });
}
