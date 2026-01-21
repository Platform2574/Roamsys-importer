document.addEventListener('DOMContentLoaded', () => {
    const fileListDiv = document.getElementById('fileList');
    const output = document.getElementById('output');

    // Store loaded files
    const loadedFiles = new Map(); // filename -> { records, content }

    // Initial file input listener
    document.getElementById('fileInput').addEventListener('change', handleFileSelect);

    function showProgress(message, percent = null, status = '') {
        let progressBarClass = 'progress-bar';
        let progressStyle = '';

        if (percent === null) {
            progressBarClass += ' indeterminate';
        } else {
            progressStyle = `width: ${percent}%`;
        }

        output.innerHTML = `
            <div class="progress-container">
                <p>${message}</p>
                <div class="progress-bar-wrapper">
                    <div class="${progressBarClass}" style="${progressStyle}"></div>
                </div>
                ${status ? `<span class="progress-status">${status}</span>` : ''}
            </div>
        `;
    }

    function handleFileSelect(event) {
        const files = Array.from(event.target.files);

        if (files.length === 0) {
            return;
        }

        showProgress(`Loading ${files.length} file(s)...`, 0, 'Starting...');

        let loadedCount = 0;
        const errors = [];

        files.forEach(file => {
            const reader = new FileReader();

            reader.onload = (e) => {
                try {
                    const content = e.target.result;
                    const records = parseCSV(content);
                    loadedFiles.set(file.name, { records, file });
                    loadedCount++;

                    const percent = Math.round((loadedCount / files.length) * 100);
                    showProgress(`Loading ${files.length} file(s)...`, percent, `Loaded ${file.name} (${records.length} records)`);

                    updateFileList();

                    if (loadedCount === files.length) {
                        if (errors.length > 0) {
                            output.innerHTML = `<p style="color: orange;">Loaded ${loadedCount - errors.length} file(s). Errors: ${errors.join(', ')}</p>`;
                        }
                        processAllFiles();
                    }
                } catch (error) {
                    errors.push(`${file.name}: ${error.message}`);
                    loadedCount++;
                    if (loadedCount === files.length) {
                        output.innerHTML = `<p style="color: red;">Errors loading files: ${errors.join(', ')}</p>`;
                    }
                }
            };

            reader.onerror = () => {
                errors.push(`${file.name}: Read error`);
                loadedCount++;
            };

            reader.readAsText(file);
        });
    }

    function updateFileList() {
        let html = '<div class="loaded-files">';
        html += '<input type="file" id="fileInput" accept=".json,.csv,.txt" multiple>';
        html += '<label for="fileInput">Choose files</label>';

        if (loadedFiles.size === 0) {
            html += '<span class="no-files-hint">Select CSV files to import</span>';
        } else {
            const fileNames = Array.from(loadedFiles.keys());
            html += fileNames.map(name => {
                const recordCount = loadedFiles.get(name).records.length;
                return `<span class="file-tag">${escapeHTML(name)} (${recordCount} records) <button class="remove-file" data-file="${escapeHTML(name)}">&times;</button></span>`;
            }).join(' ');
            html += ' <button id="clearAllFiles" class="clear-all-btn">Clear All</button>';
        }

        html += '</div>';
        fileListDiv.innerHTML = html;

        // Re-attach file input listener since we replaced the element
        const newFileInput = document.getElementById('fileInput');
        newFileInput.addEventListener('change', handleFileSelect);

        // Add event listeners for remove buttons
        document.querySelectorAll('.remove-file').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const fileName = e.target.dataset.file;
                loadedFiles.delete(fileName);
                updateFileList();
                if (loadedFiles.size > 0) {
                    processAllFiles();
                } else {
                    output.innerHTML = '';
                }
            });
        });

        document.getElementById('clearAllFiles')?.addEventListener('click', () => {
            loadedFiles.clear();
            updateFileList();
            output.innerHTML = '';
        });
    }

    function processAllFiles() {
        if (loadedFiles.size === 0) {
            output.innerHTML = '';
            return;
        }

        // Show indeterminate progress while processing
        showProgress('Processing data...', null, 'Collecting prefix data...');

        // Use setTimeout to allow the UI to update before heavy processing
        setTimeout(() => {
            try {
                // Collect all prefix data from all files with source tracking
                const allPrefixData = [];
                let totalRecords = 0;

                for (const [fileName, { records }] of loadedFiles) {
                    totalRecords += records.length;
                    const prefixData = collectPrefixesByOperator(records, fileName);

                    for (const [key, ranges] of prefixData) {
                        allPrefixData.push({ key, ranges, sourceFile: fileName });
                    }
                }

                showProgress('Processing data...', null, `Analyzing ${totalRecords.toLocaleString()} records...`);

                // Use another setTimeout to update UI before merge
                setTimeout(() => {
                    try {
                        // Merge and analyze data
                        const { mergedData, inconsistencies, directConflicts, overlapConflicts } = mergeAndAnalyze(allPrefixData);

                        showProgress('Processing data...', null, 'Rendering results...');

                        // Final setTimeout to render
                        setTimeout(() => {
                            try {
                                // Display results
                                displayResults(totalRecords, mergedData, inconsistencies, directConflicts, overlapConflicts);
                            } catch (error) {
                                output.innerHTML = `<p style="color: red;">Error displaying results: ${error.message}</p>`;
                                console.error(error);
                            }
                        }, 10);
                    } catch (error) {
                        output.innerHTML = `<p style="color: red;">Error analyzing data: ${error.message}</p>`;
                        console.error(error);
                    }
                }, 10);
            } catch (error) {
                output.innerHTML = `<p style="color: red;">Error processing files: ${error.message}</p>`;
                console.error(error);
            }
        }, 10);
    }

    function parseCSV(content) {
        const lines = content.split('\n');
        if (lines.length < 2) return [];

        const headers = parseCSVLine(lines[0]).map(h => h.trim());
        const records = [];

        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;

            const values = parseCSVLine(line);
            const record = {};
            headers.forEach((header, index) => {
                record[header] = values[index]?.trim() || '';
            });
            records.push(record);
        }

        return records;
    }

    function parseCSVLine(line) {
        const result = [];
        let current = '';
        let inQuotes = false;

        for (let i = 0; i < line.length; i++) {
            const char = line[i];
            if (char === '"') {
                if (inQuotes && line[i + 1] === '"') {
                    current += '"';
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (char === ',' && !inQuotes) {
                result.push(current);
                current = '';
            } else {
                current += char;
            }
        }
        result.push(current);
        return result;
    }

    function collectPrefixesByOperator(records, sourceFile) {
        // Map: "Country|Operator" -> array of {cc, ndc, snStart, snStop, nodeType, nodeId, vendor, sourceFile}
        const data = new Map();

        for (const record of records) {
            const country = record['Country'] || '';
            const operator = record['Operator'] || '';
            const cc = record['CC'] || '';
            const ndc = record['NDC'] || '';
            const snStart = record['SN range start'] || '';
            const snStop = record['SN range stop'] || '';
            const nodeType = record['Node type'] || '';
            const nodeId = record['Node ID'] || '';
            const vendor = record['Vendor'] || '';

            if (!cc) continue;

            const key = `${country}|${operator}`;
            if (!data.has(key)) {
                data.set(key, []);
            }

            data.get(key).push({ cc, ndc, snStart, snStop, nodeType, nodeId, vendor, sourceFile });
        }

        return data;
    }

    function mergeAndAnalyze(allPrefixData) {
        // First, generate all prefixes with their metadata and source
        const allPrefixes = []; // {prefix, country, operator, nodeType, nodeId, vendor, sourceFile}

        for (const { key, ranges, sourceFile } of allPrefixData) {
            const [country, operator] = key.split('|');

            // Group by CC+NDC base
            const byBase = new Map();
            for (const range of ranges) {
                const base = range.cc + range.ndc;
                if (!byBase.has(base)) {
                    byBase.set(base, []);
                }
                byBase.get(base).push(range);
            }

            for (const [base, baseRanges] of byBase) {
                const prefixItems = generatePrefixesForBase(base, baseRanges);
                for (const item of prefixItems) {
                    allPrefixes.push({
                        prefix: item.prefix,
                        country,
                        operator,
                        nodeType: item.nodeType || '',
                        nodeId: item.nodeId || '',
                        vendor: item.vendor || '',
                        sourceFile: item.sourceFile || sourceFile
                    });
                }
            }
        }

        // Group by prefix to find overlaps and inconsistencies
        const byPrefix = new Map();
        for (const item of allPrefixes) {
            if (!byPrefix.has(item.prefix)) {
                byPrefix.set(item.prefix, []);
            }
            byPrefix.get(item.prefix).push(item);
        }

        // Find inconsistencies: same prefix allocated to different operators across DIFFERENT files
        const inconsistencies = new Map();
        for (const [prefix, items] of byPrefix) {
            // Group by operator
            const byOp = new Map();
            for (const item of items) {
                const opKey = `${item.country}|${item.operator}`;
                if (!byOp.has(opKey)) {
                    byOp.set(opKey, []);
                }
                byOp.get(opKey).push(item);
            }

            // If multiple operators claim the same prefix, check if they come from different files
            if (byOp.size > 1) {
                const allocations = Array.from(byOp.entries()).map(([opKey, opItems]) => {
                    const [country, operator] = opKey.split('|');
                    return {
                        country,
                        operator,
                        sourceFiles: [...new Set(opItems.map(i => i.sourceFile))]
                    };
                });

                // Only flag as cross-file inconsistency if different operators come from different files
                const allSourceFiles = new Set();
                for (const alloc of allocations) {
                    for (const file of alloc.sourceFiles) {
                        allSourceFiles.add(file);
                    }
                }

                // It's a cross-file inconsistency only if there are multiple source files involved
                if (allSourceFiles.size > 1) {
                    inconsistencies.set(prefix, {
                        prefix,
                        allocations
                    });
                }
            }
        }

        // Find direct conflicts (same prefix, multiple operators) - BEFORE merging
        const directConflicts = new Map();
        for (const [prefix, items] of byPrefix) {
            const uniqueOperators = new Map();
            for (const item of items) {
                const opKey = `${item.country}|${item.operator}`;
                if (!uniqueOperators.has(opKey)) {
                    uniqueOperators.set(opKey, { country: item.country, operator: item.operator });
                }
            }
            if (uniqueOperators.size > 1) {
                directConflicts.set(prefix, Array.from(uniqueOperators.values()));
            }
        }

        // Find overlap conflicts (one prefix is a subset of another) - BEFORE merging
        // Now includes overlaps even within the same operator
        const overlapConflicts = new Map();
        const allPrefixKeys = Array.from(byPrefix.keys()).sort((a, b) => a.length - b.length);

        // Build a map of prefix -> unique operators
        const prefixOperators = new Map();
        for (const [prefix, items] of byPrefix) {
            const ops = new Map();
            for (const item of items) {
                const opKey = `${item.country}|${item.operator}`;
                if (!ops.has(opKey)) {
                    ops.set(opKey, { country: item.country, operator: item.operator });
                }
            }
            prefixOperators.set(prefix, Array.from(ops.values()));
        }

        for (let i = 0; i < allPrefixKeys.length; i++) {
            const shorter = allPrefixKeys[i];
            const shorterOwners = prefixOperators.get(shorter);

            for (let j = i + 1; j < allPrefixKeys.length; j++) {
                const longer = allPrefixKeys[j];
                if (longer.startsWith(shorter)) {
                    const longerOwners = prefixOperators.get(longer);

                    // Report all overlaps, regardless of whether same or different operator
                    const key = `${shorter}|${longer}`;
                    if (!overlapConflicts.has(key)) {
                        overlapConflicts.set(key, {
                            shorter,
                            longer,
                            shorterOwners: [...shorterOwners],
                            longerOwners: [...longerOwners]
                        });
                    }
                }
            }
        }

        // Now merge: when a shorter prefix overlaps with longer ones from different operators,
        // we need to "punch holes" in the shorter prefix to exclude the longer ones

        // First, get the best item for each prefix
        const prefixBestItem = new Map();
        for (const [prefix, items] of byPrefix) {
            const best = items.reduce((a, b) => {
                const aScore = (a.nodeType ? 1 : 0) + (a.nodeId ? 1 : 0) + (a.vendor ? 1 : 0);
                const bScore = (b.nodeType ? 1 : 0) + (b.nodeId ? 1 : 0) + (b.vendor ? 1 : 0);
                return bScore > aScore ? b : a;
            });
            prefixBestItem.set(prefix, best);
        }

        // Sort prefixes by length (longest first) so we process specific ones first
        const sortedPrefixes = Array.from(byPrefix.keys()).sort((a, b) => b.length - a.length);

        // Track which prefixes are "claimed" by longer, more specific prefixes
        const finalPrefixes = new Map(); // prefix -> item

        for (const prefix of sortedPrefixes) {
            const item = prefixBestItem.get(prefix);

            // Find all longer prefixes that start with this prefix (from ANY operator, including same)
            const longerPrefixesToExclude = [];
            for (const existingPrefix of finalPrefixes.keys()) {
                if (existingPrefix.startsWith(prefix) && existingPrefix !== prefix) {
                    longerPrefixesToExclude.push(existingPrefix);
                }
            }

            if (longerPrefixesToExclude.length === 0) {
                // No overlaps, just add this prefix
                finalPrefixes.set(prefix, item);
            } else {
                // Need to generate complement prefixes (exclude the longer ones)
                const complementPrefixes = generateComplementPrefixes(prefix, longerPrefixesToExclude);
                for (const compPrefix of complementPrefixes) {
                    finalPrefixes.set(compPrefix, {
                        ...item,
                        prefix: compPrefix
                    });
                }
            }
        }

        // Build final merged data grouped by country/operator
        const byOperator = new Map();
        for (const [prefix, item] of finalPrefixes) {
            const key = `${item.country}|${item.operator}`;
            if (!byOperator.has(key)) {
                byOperator.set(key, { country: item.country, operator: item.operator, prefixItems: [] });
            }
            byOperator.get(key).prefixItems.push({
                prefix,
                nodeType: item.nodeType,
                nodeId: item.nodeId,
                vendor: item.vendor,
                sourceFile: item.sourceFile
            });
        }

        const mergedData = Array.from(byOperator.values());
        mergedData.sort((a, b) => {
            if (a.country !== b.country) return a.country.localeCompare(b.country);
            return a.operator.localeCompare(b.operator);
        });

        for (const item of mergedData) {
            item.prefixItems.sort((a, b) => a.prefix.localeCompare(b.prefix));
        }

        return { mergedData, inconsistencies, directConflicts, overlapConflicts };
    }

    // Generate prefixes that cover 'basePrefix' but exclude all prefixes in 'excludePrefixes'
    // Example: basePrefix='44778501', excludePrefixes=['447785011211', '447785011212']
    // Should return prefixes covering 44778501* except 447785011211 and 447785011212
    function generateComplementPrefixes(basePrefix, excludePrefixes) {
        // Get the suffixes to exclude (part after basePrefix)
        const exclusionSuffixes = excludePrefixes
            .filter(p => p.startsWith(basePrefix) && p.length > basePrefix.length)
            .map(p => p.substring(basePrefix.length));

        if (exclusionSuffixes.length === 0) {
            return [basePrefix];
        }

        const result = [];
        subtractPrefixes('', exclusionSuffixes, result);

        // Prepend basePrefix to all results
        return result.map(suffix => basePrefix + suffix);
    }

    // Generate all single-digit prefixes that cover everything EXCEPT the exclusions
    // currentPrefix: the prefix we've built so far (relative to base)
    // exclusions: suffixes that should be excluded (relative to base)
    function subtractPrefixes(currentPrefix, exclusions, result) {
        // Filter to exclusions that start with currentPrefix
        const relevant = exclusions.filter(e => e.startsWith(currentPrefix));

        if (relevant.length === 0) {
            // No exclusions affect this prefix, include it
            result.push(currentPrefix);
            return;
        }

        // Check if currentPrefix itself is in exclusions
        if (relevant.includes(currentPrefix)) {
            // This exact prefix is excluded, don't include it
            return;
        }

        // We need to go deeper - for each digit 0-9, check if it's fully/partially excluded
        for (let d = 0; d <= 9; d++) {
            const digit = d.toString();
            const nextPrefix = currentPrefix + digit;

            // Find exclusions that affect this digit
            const digitExclusions = relevant.filter(e =>
                e.length > currentPrefix.length && e[currentPrefix.length] === digit
            );

            if (digitExclusions.length === 0) {
                // This digit is not excluded at all, include it fully
                result.push(nextPrefix);
            } else if (digitExclusions.includes(nextPrefix)) {
                // This exact digit prefix is excluded, skip entirely
                continue;
            } else {
                // Partial exclusion - need to recurse deeper
                subtractPrefixes(nextPrefix, exclusions, result);
            }
        }
    }

    function generatePrefixesForBase(base, ranges) {
        // Returns array of {prefix, nodeType, nodeId, vendor, sourceFile}
        const prefixes = [];

        for (const range of ranges) {
            const { snStart, snStop, nodeType, nodeId, vendor, sourceFile } = range;
            const metadata = { nodeType, nodeId, vendor, sourceFile };

            // No SN range - just the base prefix
            if (!snStart && !snStop) {
                prefixes.push({ prefix: base, ...metadata });
                continue;
            }

            // Single number or no stop
            if (!snStop || snStart === snStop) {
                prefixes.push({ prefix: base + snStart, ...metadata });
                continue;
            }

            // Range - generate minimal prefixes
            const rangePrefixes = generateMinimalPrefixesForRange(base, snStart, snStop);
            for (const p of rangePrefixes) {
                prefixes.push({ prefix: p, ...metadata });
            }
        }

        return prefixes;
    }

    function generateMinimalPrefixesForRange(base, start, stop) {
        // Pad start to same length as stop
        const len = Math.max(start.length, stop.length);
        const startPadded = start.padStart(len, '0');
        const stopPadded = stop.padStart(len, '0');

        // Check if range covers all numbers at this length (e.g., 0000-9999)
        if (isCompleteRange(startPadded, stopPadded)) {
            return [base];
        }

        // Generate minimal prefixes that cover the range
        const prefixes = [];
        generatePrefixesCovering(startPadded, stopPadded, base, prefixes);
        return prefixes;
    }

    function isCompleteRange(start, stop) {
        return start.split('').every(c => c === '0') &&
               stop.split('').every(c => c === '9');
    }

    function generatePrefixesCovering(start, stop, prefix, result) {
        // If start equals stop, it's a single number
        if (start === stop) {
            result.push(prefix + start);
            return;
        }

        // If this is a complete range at this level, just use the prefix
        if (isCompleteRange(start, stop)) {
            result.push(prefix);
            return;
        }

        const len = start.length;

        if (len === 0) {
            result.push(prefix);
            return;
        }

        const startDigit = parseInt(start[0]);
        const stopDigit = parseInt(stop[0]);
        const startRest = start.substring(1);
        const stopRest = stop.substring(1);
        const allZeros = '0'.repeat(len - 1);
        const allNines = '9'.repeat(len - 1);

        if (startDigit === stopDigit) {
            // Same leading digit - recurse with that digit added to prefix
            generatePrefixesCovering(startRest, stopRest, prefix + start[0], result);
        } else {
            // Different leading digits - handle start partial, middle complete, end partial

            // Start partial (if not starting at xxx000...)
            if (startRest !== allZeros) {
                generatePrefixesCovering(startRest, allNines, prefix + startDigit, result);
                // Move to next digit for middle
                for (let d = startDigit + 1; d < stopDigit; d++) {
                    result.push(prefix + d);
                }
            } else {
                // Start is complete from this digit
                for (let d = startDigit; d < stopDigit; d++) {
                    result.push(prefix + d);
                }
            }

            // End partial (if not ending at xxx999...)
            if (stopRest !== allNines) {
                generatePrefixesCovering(allZeros, stopRest, prefix + stopDigit, result);
            } else {
                result.push(prefix + stopDigit);
            }
        }
    }

    function displayResults(recordCount, summarizedData, inconsistencies, directConflicts, overlapConflicts) {

        let totalPrefixes = summarizedData.reduce((sum, d) => sum + d.prefixItems.length, 0);

        // Stats bar
        let html = '<div class="stats-bar">';
        html += `<div class="stat-item">Files: <span class="stat-value">${loadedFiles.size}</span></div>`;
        html += '<div class="stat-divider"></div>';
        html += `<div class="stat-item">Records: <span class="stat-value">${recordCount.toLocaleString()}</span></div>`;
        html += '<div class="stat-divider"></div>';
        html += `<div class="stat-item">Operators: <span class="stat-value">${summarizedData.length.toLocaleString()}</span></div>`;
        html += '<div class="stat-divider"></div>';
        html += `<div class="stat-item">Prefixes: <span class="stat-value">${totalPrefixes.toLocaleString()}</span></div>`;

        // Conflict badges
        const hasConflicts = directConflicts.size > 0 || overlapConflicts.size > 0 || inconsistencies.size > 0;
        if (hasConflicts) {
            html += '<div class="stat-divider"></div>';
            html += '<div class="conflict-badges">';
            if (inconsistencies.size > 0) {
                html += `<span class="conflict-badge conflict-badge-inconsistent" id="scrollToInconsistencies">${inconsistencies.size} Inconsistencies</span>`;
            }
            if (directConflicts.size > 0) {
                html += `<span class="conflict-badge conflict-badge-direct" id="scrollToDirectConflicts">${directConflicts.size} Duplicates</span>`;
            }
            if (overlapConflicts.size > 0) {
                html += `<span class="conflict-badge conflict-badge-overlap" id="scrollToOverlapConflicts">${overlapConflicts.size} Overlaps</span>`;
            }
            html += '</div>';
        }

        // Download buttons
        html += '<div class="download-buttons">';
        html += `<button id="downloadCSV">CSV</button>`;
        html += `<button id="downloadJSON">JSON</button>`;
        html += '</div>';
        html += '</div>';

        // Search filters
        html += '<div class="search-filters">';
        html += '<div class="filter-row">';
        html += '<input type="text" id="filterCountry" placeholder="Filter by Country...">';
        html += '<input type="text" id="filterOperator" placeholder="Filter by Operator...">';
        html += '<input type="text" id="filterPrefix" placeholder="Filter by Prefix...">';
        html += '<input type="text" id="filterSource" placeholder="Filter by Source File...">';
        html += '<button id="clearFilters">Clear</button>';
        html += '</div>';
        html += '<span id="filteredCount" class="filtered-count"></span>';
        html += '</div>';

        // Display inconsistencies section (same prefix, different operators across files)
        if (inconsistencies.size > 0) {
            html += '<div class="conflicts-section">';
            html += '<h4 class="collapsible-header" id="toggleInconsistencies">';
            html += '<span class="toggle-icon">&#9654;</span> ';
            html += `Cross-File Inconsistencies (${inconsistencies.size} - same prefix allocated to different operators in different files)`;
            html += '</h4>';
            html += '<div class="collapsible-content" id="inconsistenciesContent" style="display: none;">';
            html += '<table class="conflicts-table">';
            html += '<thead><tr><th>Prefix</th><th>Operator</th><th>Country</th><th>Source File(s)</th></tr></thead>';
            html += '<tbody>';

            for (const [prefix, data] of inconsistencies) {
                const rowCount = data.allocations.length;
                let first = true;
                for (const alloc of data.allocations) {
                    html += `<tr class="conflict-row-inconsistent">`;
                    if (first) {
                        html += `<td rowspan="${rowCount}"><code>${escapeHTML(prefix)}</code></td>`;
                        first = false;
                    }
                    html += `<td>${escapeHTML(alloc.operator)}</td>`;
                    html += `<td>${escapeHTML(alloc.country)}</td>`;
                    html += `<td>${alloc.sourceFiles.map(f => escapeHTML(f)).join(', ')}</td>`;
                    html += `</tr>`;
                }
            }

            html += '</tbody></table>';
            html += '</div>';
            html += '</div>';
        }

        // Display conflicts section if any (hidden by default)
        if (directConflicts.size > 0) {
            html += '<div class="conflicts-section">';
            html += '<h4 class="collapsible-header" id="toggleDirectConflicts">';
            html += '<span class="toggle-icon">&#9654;</span> ';
            html += `Direct Conflicts (${directConflicts.size} - same prefix, multiple operators)`;
            html += '</h4>';
            html += '<div class="collapsible-content" id="directConflictsContent" style="display: none;">';
            html += '<table class="conflicts-table">';
            html += '<thead><tr><th>Prefix</th><th>Allocated To</th></tr></thead>';
            html += '<tbody>';

            for (const [prefix, owners] of directConflicts) {
                const ownerList = owners.map(o => `${escapeHTML(o.operator)} (${escapeHTML(o.country)})`).join('<br>');
                html += `<tr class="conflict-row-direct">
                    <td>${escapeHTML(prefix)}</td>
                    <td>${ownerList}</td>
                </tr>`;
            }

            html += '</tbody></table>';
            html += '</div>';
            html += '</div>';
        }

        if (overlapConflicts.size > 0) {
            html += '<div class="conflicts-section">';
            html += '<h4 class="collapsible-header" id="toggleOverlapConflicts">';
            html += '<span class="toggle-icon">&#9654;</span> ';
            html += `Overlap Conflicts (${overlapConflicts.size} - prefix contains another operator's numbers)`;
            html += '</h4>';
            html += '<div class="collapsible-content" id="overlapConflictsContent" style="display: none;">';
            html += '<table class="conflicts-table">';
            html += '<thead><tr><th>Broader Prefix</th><th>Owner</th><th>Overlaps With</th><th>Owner</th></tr></thead>';
            html += '<tbody>';

            for (const [, conflict] of overlapConflicts) {
                const shorterOwnerList = conflict.shorterOwners.map(o => `${escapeHTML(o.operator)} (${escapeHTML(o.country)})`).join('<br>');
                const longerOwnerList = conflict.longerOwners.map(o => `${escapeHTML(o.operator)} (${escapeHTML(o.country)})`).join('<br>');
                html += `<tr class="conflict-row-overlap">
                    <td>${escapeHTML(conflict.shorter)}</td>
                    <td>${shorterOwnerList}</td>
                    <td>${escapeHTML(conflict.longer)}</td>
                    <td>${longerOwnerList}</td>
                </tr>`;
            }

            html += '</tbody></table>';
            html += '</div>';
            html += '</div>';
        }

        // Build set of conflicting prefixes for highlighting
        const conflictingPrefixes = new Set();
        for (const prefix of directConflicts.keys()) {
            conflictingPrefixes.add(prefix);
        }
        for (const [, conflict] of overlapConflicts) {
            conflictingPrefixes.add(conflict.shorter);
            conflictingPrefixes.add(conflict.longer);
        }
        const inconsistentPrefixes = new Set(inconsistencies.keys());

        // Results table
        html += '<div class="table-container">';
        html += '<table class="results-table">';
        html += '<thead><tr>';
        html += '<th class="sortable" data-sort="country">Country <span class="sort-icon"></span></th>';
        html += '<th class="sortable" data-sort="operator">Operator <span class="sort-icon"></span></th>';
        html += '<th class="sortable sort-active sort-asc" data-sort="prefix">Prefix <span class="sort-icon">▲</span></th>';
        html += '<th class="sortable" data-sort="nodeType">Node Type <span class="sort-icon"></span></th>';
        html += '<th class="sortable" data-sort="nodeId">Node ID <span class="sort-icon"></span></th>';
        html += '<th class="sortable" data-sort="vendor">Vendor <span class="sort-icon"></span></th>';
        html += '<th class="sortable" data-sort="sourceFile">Source <span class="sort-icon"></span></th>';
        html += '<th class="sortable" data-sort="status">Status <span class="sort-icon"></span></th>';
        html += '</tr></thead>';
        html += '<tbody>';

        const outputData = [];

        for (const item of summarizedData) {
            for (const prefixItem of item.prefixItems) {
                const isInconsistent = inconsistentPrefixes.has(prefixItem.prefix);
                const isDirectConflict = directConflicts.has(prefixItem.prefix);
                const isOverlapConflict = !isDirectConflict && conflictingPrefixes.has(prefixItem.prefix);

                let status = 'OK';
                if (isInconsistent) status = 'INCONSISTENT';
                else if (isDirectConflict) status = 'DUPLICATE';
                else if (isOverlapConflict) status = 'OVERLAP';

                outputData.push({
                    country: item.country,
                    operator: item.operator,
                    prefix: prefixItem.prefix,
                    nodeType: prefixItem.nodeType || '',
                    nodeId: prefixItem.nodeId || '',
                    vendor: prefixItem.vendor || '',
                    sourceFile: prefixItem.sourceFile || '',
                    status: status
                });
            }
        }

        // Sort by prefix by default
        outputData.sort((a, b) => a.prefix.localeCompare(b.prefix));

        // Render initial table rows
        for (const row of outputData) {
            html += renderTableRow(row, directConflicts, conflictingPrefixes, inconsistentPrefixes);
        }

        html += '</tbody></table>';
        html += '</div>';

        output.innerHTML = html;

        // Store output data for filtering and sorting
        window.allOutputData = outputData;
        window.directConflicts = directConflicts;
        window.conflictingPrefixes = conflictingPrefixes;
        window.inconsistentPrefixes = inconsistentPrefixes;
        window.currentSort = { field: 'prefix', direction: 'asc' };

        // Add event listeners for download buttons
        document.getElementById('downloadCSV').addEventListener('click', () => downloadCSV(getFilteredData()));
        document.getElementById('downloadJSON').addEventListener('click', () => downloadJSON(getFilteredData()));

        // Add event listeners for search filters
        const filterCountry = document.getElementById('filterCountry');
        const filterOperator = document.getElementById('filterOperator');
        const filterPrefix = document.getElementById('filterPrefix');
        const filterSource = document.getElementById('filterSource');
        const clearFilters = document.getElementById('clearFilters');

        const applyFilters = () => {
            const countryFilter = filterCountry.value.toLowerCase();
            const operatorFilter = filterOperator.value.toLowerCase();
            const prefixFilter = filterPrefix.value;
            const sourceFilter = filterSource.value.toLowerCase();

            let filtered = window.allOutputData.filter(row => {
                const matchCountry = !countryFilter || row.country.toLowerCase().includes(countryFilter);
                const matchOperator = !operatorFilter || row.operator.toLowerCase().includes(operatorFilter);
                // Prefix filter: show rows where either the filter starts with the prefix OR the prefix starts with the filter
                const matchPrefix = !prefixFilter || row.prefix.startsWith(prefixFilter) || prefixFilter.startsWith(row.prefix);
                const matchSource = !sourceFilter || row.sourceFile.toLowerCase().includes(sourceFilter);
                return matchCountry && matchOperator && matchPrefix && matchSource;
            });

            // Apply current sort
            const { field, direction } = window.currentSort || { field: 'prefix', direction: 'asc' };
            const multiplier = direction === 'asc' ? 1 : -1;

            filtered = [...filtered].sort((a, b) => {
                let aVal = a[field];
                let bVal = b[field];

                // Custom sort order for status
                if (field === 'status') {
                    const statusOrder = { 'INCONSISTENT': 0, 'DUPLICATE': 1, 'OVERLAP': 2, 'OK': 3 };
                    return (statusOrder[aVal] - statusOrder[bVal]) * multiplier;
                }

                return aVal.localeCompare(bVal) * multiplier;
            });

            updateTable(filtered);
        };

        filterCountry.addEventListener('input', applyFilters);
        filterOperator.addEventListener('input', applyFilters);
        filterPrefix.addEventListener('input', applyFilters);
        filterSource.addEventListener('input', applyFilters);

        clearFilters.addEventListener('click', () => {
            filterCountry.value = '';
            filterOperator.value = '';
            filterPrefix.value = '';
            filterSource.value = '';
            applyFilters();
        });

        // Add toggle functionality for collapsible sections
        const toggleInconsistencies = document.getElementById('toggleInconsistencies');
        const toggleDirectConflicts = document.getElementById('toggleDirectConflicts');
        const toggleOverlapConflicts = document.getElementById('toggleOverlapConflicts');

        if (toggleInconsistencies) {
            toggleInconsistencies.addEventListener('click', () => {
                toggleSection('inconsistenciesContent', toggleInconsistencies);
            });
        }

        if (toggleDirectConflicts) {
            toggleDirectConflicts.addEventListener('click', () => {
                toggleSection('directConflictsContent', toggleDirectConflicts);
            });
        }

        if (toggleOverlapConflicts) {
            toggleOverlapConflicts.addEventListener('click', () => {
                toggleSection('overlapConflictsContent', toggleOverlapConflicts);
            });
        }

        // Add click handlers for conflict badges to scroll to and expand sections
        const scrollToInconsistencies = document.getElementById('scrollToInconsistencies');
        const scrollToDirectConflicts = document.getElementById('scrollToDirectConflicts');
        const scrollToOverlapConflicts = document.getElementById('scrollToOverlapConflicts');

        if (scrollToInconsistencies && toggleInconsistencies) {
            scrollToInconsistencies.addEventListener('click', () => {
                const content = document.getElementById('inconsistenciesContent');
                if (content.style.display === 'none') {
                    toggleSection('inconsistenciesContent', toggleInconsistencies);
                }
                toggleInconsistencies.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        }

        if (scrollToDirectConflicts && toggleDirectConflicts) {
            scrollToDirectConflicts.addEventListener('click', () => {
                const content = document.getElementById('directConflictsContent');
                if (content.style.display === 'none') {
                    toggleSection('directConflictsContent', toggleDirectConflicts);
                }
                toggleDirectConflicts.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        }

        if (scrollToOverlapConflicts && toggleOverlapConflicts) {
            scrollToOverlapConflicts.addEventListener('click', () => {
                const content = document.getElementById('overlapConflictsContent');
                if (content.style.display === 'none') {
                    toggleSection('overlapConflictsContent', toggleOverlapConflicts);
                }
                toggleOverlapConflicts.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        }

        // Add sort functionality to table headers
        const sortableHeaders = document.querySelectorAll('.sortable');
        sortableHeaders.forEach(header => {
            header.addEventListener('click', () => {
                const field = header.dataset.sort;
                const currentDirection = window.currentSort.field === field ? window.currentSort.direction : null;
                const newDirection = currentDirection === 'asc' ? 'desc' : 'asc';

                window.currentSort = { field, direction: newDirection };

                // Update header styles
                sortableHeaders.forEach(h => {
                    h.classList.remove('sort-active', 'sort-asc', 'sort-desc');
                    h.querySelector('.sort-icon').textContent = '';
                });
                header.classList.add('sort-active', `sort-${newDirection}`);
                header.querySelector('.sort-icon').textContent = newDirection === 'asc' ? '▲' : '▼';

                // Re-sort and update table
                applyFilters();
            });
        });
    }

    function renderTableRow(row, directConflicts, conflictingPrefixes, inconsistentPrefixes) {
        const isInconsistent = inconsistentPrefixes.has(row.prefix);
        const isDirectConflict = directConflicts.has(row.prefix);
        const isOverlapConflict = !isDirectConflict && conflictingPrefixes.has(row.prefix);

        let rowClass = '';
        if (isInconsistent) rowClass = 'conflict-row-inconsistent';
        else if (isDirectConflict) rowClass = 'conflict-row-direct';
        else if (isOverlapConflict) rowClass = 'conflict-row-overlap';

        let statusClass = 'status-ok';
        if (row.status === 'INCONSISTENT') statusClass = 'status-inconsistent';
        else if (row.status === 'DUPLICATE') statusClass = 'status-duplicate';
        else if (row.status === 'OVERLAP') statusClass = 'status-overlap';

        return `<tr class="${rowClass}">
            <td>${escapeHTML(row.country)}</td>
            <td>${escapeHTML(row.operator)}</td>
            <td><code>${escapeHTML(row.prefix)}</code></td>
            <td>${escapeHTML(row.nodeType)}</td>
            <td>${escapeHTML(row.nodeId)}</td>
            <td>${escapeHTML(row.vendor)}</td>
            <td>${escapeHTML(row.sourceFile)}</td>
            <td><span class="${statusClass}">${row.status}</span></td>
        </tr>`;
    }

    function toggleSection(contentId, headerElement) {
        const content = document.getElementById(contentId);
        const icon = headerElement.querySelector('.toggle-icon');

        if (content.style.display === 'none') {
            content.style.display = 'block';
            icon.innerHTML = '&#9660;'; // Down arrow
        } else {
            content.style.display = 'none';
            icon.innerHTML = '&#9654;'; // Right arrow
        }
    }

    function getFilteredData() {
        const filterCountry = document.getElementById('filterCountry')?.value.toLowerCase() || '';
        const filterOperator = document.getElementById('filterOperator')?.value.toLowerCase() || '';
        const filterPrefix = document.getElementById('filterPrefix')?.value || '';
        const filterSource = document.getElementById('filterSource')?.value.toLowerCase() || '';

        let data = window.allOutputData;

        // Apply filters
        if (filterCountry || filterOperator || filterPrefix || filterSource) {
            data = data.filter(row => {
                const matchCountry = !filterCountry || row.country.toLowerCase().includes(filterCountry);
                const matchOperator = !filterOperator || row.operator.toLowerCase().includes(filterOperator);
                // Prefix filter: show rows where either the filter starts with the prefix OR the prefix starts with the filter
                const matchPrefix = !filterPrefix || row.prefix.startsWith(filterPrefix) || filterPrefix.startsWith(row.prefix);
                const matchSource = !filterSource || row.sourceFile.toLowerCase().includes(filterSource);
                return matchCountry && matchOperator && matchPrefix && matchSource;
            });
        }

        // Apply sorting
        const { field, direction } = window.currentSort || { field: 'prefix', direction: 'asc' };
        const multiplier = direction === 'asc' ? 1 : -1;

        data = [...data].sort((a, b) => {
            let aVal = a[field];
            let bVal = b[field];

            // Custom sort order for status
            if (field === 'status') {
                const statusOrder = { 'INCONSISTENT': 0, 'DUPLICATE': 1, 'OVERLAP': 2, 'OK': 3 };
                return (statusOrder[aVal] - statusOrder[bVal]) * multiplier;
            }

            return aVal.localeCompare(bVal) * multiplier;
        });

        return data;
    }

    function updateTable(data) {
        const tbody = document.querySelector('.results-table tbody');
        if (!tbody) return;

        let html = '';
        for (const row of data) {
            html += renderTableRow(row, window.directConflicts, window.conflictingPrefixes, window.inconsistentPrefixes);
        }

        tbody.innerHTML = html;

        // Update count display
        const countDisplay = document.getElementById('filteredCount');
        if (countDisplay) {
            if (data.length < window.allOutputData.length) {
                countDisplay.textContent = `Showing ${data.length.toLocaleString()} of ${window.allOutputData.length.toLocaleString()}`;
            } else {
                countDisplay.textContent = '';
            }
        }
    }

    function escapeHTML(text) {
        if (text === null || text === undefined) return '';
        const div = document.createElement('div');
        div.textContent = String(text);
        return div.innerHTML;
    }

    function downloadCSV(data) {
        if (!data || data.length === 0) {
            alert('No data to download');
            return;
        }

        let csv = 'Country,Operator,Prefix,Node Type,Node ID,Vendor,Source File,Status\n';
        for (const row of data) {
            const country = row.country.replace(/"/g, '""');
            const operator = row.operator.replace(/"/g, '""');
            const nodeType = (row.nodeType || '').replace(/"/g, '""');
            const nodeId = (row.nodeId || '').replace(/"/g, '""');
            const vendor = (row.vendor || '').replace(/"/g, '""');
            const sourceFile = (row.sourceFile || '').replace(/"/g, '""');
            csv += `"${country}","${operator}","${row.prefix}","${nodeType}","${nodeId}","${vendor}","${sourceFile}","${row.status}"\n`;
        }

        downloadFile(csv, 'prefix_allocations.csv', 'text/csv');
    }

    function downloadJSON(data) {
        if (!data || data.length === 0) {
            alert('No data to download');
            return;
        }

        const json = JSON.stringify(data, null, 2);
        downloadFile(json, 'prefix_allocations.json', 'application/json');
    }

    function downloadFile(content, filename, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
});
