const rateSources = [
    "https://latest.currency-api.pages.dev/v1/currencies/usd.json",
    "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json"
];
const rateKey = "currency-converter-rates";
const historyKey = "currency-converter-history";
const reuseRatesFor = 30 * 60 * 1000;
const maxAmount = 1_000_000_000_000;
const historyLimit = 6;
const names = new Intl.DisplayNames(undefined, { type: "currency" });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const rateFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 7 });

const form = document.querySelector(".converter");
const amount = document.querySelector("#amount");
const amountError = document.querySelector("#amount-error");
const from = document.querySelector("#from");
const to = document.querySelector("#to");
const fromName = document.querySelector("#from-name");
const toName = document.querySelector("#to-name");
const resultInput = document.querySelector("#conversion-input");
const converted = document.querySelector("#converted");
const status = document.querySelector("#conversion-status");
const rateDetails = document.querySelector("#rate-details");
const unitRate = document.querySelector("#unit-rate");
const rateDate = document.querySelector("#rate-date");
const refresh = document.querySelector("#refresh");
const historyList = document.querySelector("#history-list");
const historyEmpty = document.querySelector("#history-empty");
const clearHistory = document.querySelector("#clear-history");

function readStorage(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
}

function saveStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // The current session still works without local storage.
    }
}

function isRate(value) {
    return Number.isFinite(value) && value > 0;
}

function isRateDate(value) {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
}

function isRateTable(value) {
    return isRateDate(value?.date) && value?.usd?.usd === 1;
}

function validAmount(value) {
    return Number.isFinite(value) && value >= 0 && value <= maxAmount;
}

function validHistory(entry) {
    return currencyCodes.includes(entry?.from) && currencyCodes.includes(entry?.to)
        && validAmount(entry.amount) && Number.isFinite(entry.converted) && entry.converted >= 0
        && (isRateDate(entry.date) || (entry.from === entry.to && entry.date === null));
}

const storedRates = readStorage(rateKey);
let rates = isRateTable(storedRates) && Number.isFinite(storedRates.fetchedAt) ? storedRates : null;
const storedHistory = readStorage(historyKey);
let history = Array.isArray(storedHistory) ? storedHistory.filter(validHistory).slice(0, historyLimit) : [];
let pendingRates;
let requestId = 0;
let copyText = "";

async function fetchRates() {
    for (const url of rateSources) {
        try {
            const response = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(5000) });
            if (!response.ok) continue;
            const data = await response.json();
            if (!isRateTable(data)) continue;
            if (rates && data.date < rates.date) continue;

            rates = { ...data, fetchedAt: Date.now(), saved: false };
            saveStorage(rateKey, { ...rates, saved: true });
            return rates;
        } catch {
            // Try the mirror before falling back to a previously fetched table.
        }
    }
    if (rates) return { ...rates, saved: true };
    throw new Error("No rate table available");
}

async function getRates(force) {
    const age = rates ? Date.now() - rates.fetchedAt : Infinity;
    if (!force && age >= 0 && age < reuseRatesFor) return rates;
    if (!pendingRates) {
        refresh.disabled = true;
        pendingRates = fetchRates().finally(() => {
            pendingRates = undefined;
            refresh.disabled = false;
        });
    }
    return pendingRates;
}

function formatMoney(value, code) {
    const options = { style: "currency", currency: code, currencyDisplay: "code" };
    if (value > 0 && value < 1) options.maximumSignificantDigits = 7;
    return new Intl.NumberFormat(undefined, options).format(value);
}

function updateNames() {
    fromName.textContent = names.of(from.value);
    toName.textContent = names.of(to.value);
}

function showStatus(message) {
    status.classList.remove("announcement");
    resultInput.hidden = true;
    converted.hidden = true;
    rateDetails.hidden = true;
    status.textContent = message;
    copyText = "";
}

function clearAmountError() {
    amount.removeAttribute("aria-invalid");
    amountError.hidden = true;
}

function renderHistory() {
    const rows = history.map(entry => {
        const row = document.createElement("li");
        const button = document.createElement("button");
        const equation = document.createElement("span");
        button.type = "button";
        equation.textContent = `${formatMoney(entry.amount, entry.from)} → ${formatMoney(entry.converted, entry.to)}`;
        button.append(equation);
        if (entry.date) {
            const date = document.createElement("time");
            date.dateTime = entry.date;
            date.textContent = dateFormat.format(new Date(entry.date));
            button.append(date);
        }
        button.addEventListener("click", () => {
            amount.value = entry.amount;
            from.value = entry.from;
            to.value = entry.to;
            updateNames();
            amount.focus();
            convert({ remember: true });
        });
        row.append(button);
        return row;
    });
    historyList.replaceChildren(...rows);
    historyEmpty.hidden = rows.length > 0;
    clearHistory.hidden = rows.length === 0;
}

function saveConversion(entry) {
    history = [entry, ...history.filter(previous => previous.amount !== entry.amount
        || previous.from !== entry.from || previous.to !== entry.to)].slice(0, historyLimit);
    saveStorage(historyKey, history);
    renderHistory();
}

async function convert({ remember = false, force = false } = {}) {
    const id = ++requestId;
    const value = amount.valueAsNumber;
    const source = from.value;
    const target = to.value;
    clearAmountError();
    if (!validAmount(value)) {
        showStatus("Enter a valid amount to convert.");
        amountError.textContent = "Enter an amount between 0 and 1 trillion.";
        amountError.hidden = false;
        amount.setAttribute("aria-invalid", "true");
        amount.focus();
        return;
    }

    const sameCurrency = source === target;
    let table = null;
    if (!sameCurrency || force) {
        showStatus(force ? "Refreshing exchange rates…" : "Loading exchange rates…");
        try {
            table = await getRates(force);
        } catch {
            if (id === requestId) showStatus("Couldn’t load rates. Check your connection and try Refresh rates.");
            return;
        }
    }
    if (id !== requestId) return;

    const sourceRate = table?.usd[source.toLowerCase()];
    const targetRate = table?.usd[target.toLowerCase()];
    if (!sameCurrency && (!isRate(sourceRate) || !isRate(targetRate))) {
        showStatus("A rate for this pair is unavailable. Try another currency.");
        return;
    }

    const rate = sameCurrency ? 1 : targetRate / sourceRate;
    const result = value * rate;
    if (!isRate(rate) || !Number.isFinite(result)) {
        showStatus("This conversion could not be calculated.");
        return;
    }

    const usedDate = sameCurrency ? null : table.date;
    resultInput.textContent = `${formatMoney(value, source)} equals`;
    converted.textContent = formatMoney(result, target);
    unitRate.textContent = `1 ${source} = ${rateFormat.format(rate)} ${target}`;
    rateDate.textContent = usedDate ? `Rate date: ${dateFormat.format(new Date(usedDate))}` : "Same-currency conversion";
    copyText = `${formatMoney(value, source)} = ${converted.textContent}`;
    resultInput.hidden = converted.hidden = rateDetails.hidden = false;
    status.textContent = `${copyText}${!sameCurrency && table.saved ? ". Using saved rates." : ""}`;
    status.classList.add("announcement");
    if (!sameCurrency && table.saved) rateDate.textContent += " · Saved rates";
    if (remember) saveConversion({ amount: value, from: source, to: target, converted: result, date: usedDate });
}

function invalidate() {
    requestId++;
    clearAmountError();
    updateNames();
    showStatus("Choose Convert to calculate this amount.");
}

for (const select of [from, to]) {
    select.replaceChildren(...currencyCodes.map(code => new Option(code, code)));
    select.addEventListener("change", invalidate);
}
from.value = "USD";
to.value = "INR";
updateNames();
amount.addEventListener("input", invalidate);

form.addEventListener("submit", event => {
    event.preventDefault();
    convert({ remember: true });
});

document.querySelector("#swap").addEventListener("click", () => {
    [from.value, to.value] = [to.value, from.value];
    updateNames();
    convert({ remember: true });
});

for (const button of document.querySelectorAll(".popular button")) {
    button.addEventListener("click", () => {
        from.value = button.dataset.from;
        to.value = button.dataset.to;
        updateNames();
        convert({ remember: true });
    });
}

refresh.addEventListener("click", () => convert({ force: true }));
clearHistory.addEventListener("click", () => {
    history = [];
    saveStorage(historyKey, history);
    renderHistory();
    amount.focus();
});

document.querySelector("#copy").addEventListener("click", async () => {
    const text = copyText;
    try {
        await navigator.clipboard.writeText(text);
        if (text !== copyText) return;
        status.classList.remove("announcement");
        status.textContent = "Conversion copied.";
    } catch {
        if (text !== copyText) return;
        status.classList.remove("announcement");
        status.textContent = "Couldn’t copy automatically. Select the result to copy it.";
    }
});

renderHistory();
convert();
