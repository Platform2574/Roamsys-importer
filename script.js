document.addEventListener('DOMContentLoaded', () => {
    const fileInput = document.getElementById('fileInput');
    const output = document.getElementById('output');

    fileInput.addEventListener('change', handleFileSelect);

    function handleFileSelect(event) {
        const file = event.target.files[0];

        if (!file) {
            return;
        }

        output.innerHTML = `<p>Loading file: <strong>${file.name}</strong></p>`;

        const reader = new FileReader();

        reader.onload = (e) => {
            try {
                const content = e.target.result;
                processRoamsysData(file, content);
            } catch (error) {
                output.innerHTML = `<p style="color: red;">Error reading file: ${error.message}</p>`;
            }
        };

        reader.onerror = () => {
            output.innerHTML = '<p style="color: red;">Error reading file</p>';
        };

        reader.readAsText(file);
    }

    function processRoamsysData(file, content) {
        try {
            const records = parseCSV(content);
            const prefixData = collectPrefixesByOperator(records);
            const summarizedData = summarizeAllPrefixes(prefixData);
            displayResults(file, records.length, summarizedData);
        } catch (error) {
            output.innerHTML = `<p style="color: red;">Error processing file: ${error.message}</p>`;
            console.error(error);
        }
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

    function collectPrefixesByOperator(records) {
        // Map: "Country|Operator" -> array of {cc, ndc, snStart, snStop, nodeType, nodeId, vendor}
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

            data.get(key).push({ cc, ndc, snStart, snStop, nodeType, nodeId, vendor });
        }

        return data;
    }

    function summarizeAllPrefixes(data) {
        const results = [];

        for (const [key, ranges] of data) {
            const [country, operator] = key.split('|');

            // Group by CC+NDC base to find opportunities to summarize
            const byBase = new Map();

            for (const range of ranges) {
                const base = range.cc + range.ndc;
                if (!byBase.has(base)) {
                    byBase.set(base, []);
                }
                byBase.get(base).push(range);
            }

            const prefixItems = [];

            for (const [base, baseRanges] of byBase) {
                const basePrefixes = generatePrefixesForBase(base, baseRanges);
                prefixItems.push(...basePrefixes);
            }

            // Minimize prefixes but keep metadata
            const minimizedPrefixes = minimizePrefixesWithMetadata(prefixItems);

            // Sort by prefix
            minimizedPrefixes.sort((a, b) => a.prefix.localeCompare(b.prefix));

            results.push({
                country,
                operator,
                prefixItems: minimizedPrefixes
            });
        }

        // Sort by country, then operator
        results.sort((a, b) => {
            if (a.country !== b.country) return a.country.localeCompare(b.country);
            return a.operator.localeCompare(b.operator);
        });

        return results;
    }

    function findConflicts(summarizedData) {
        // Build a map of prefix -> list of {country, operator}
        const prefixOwners = new Map();

        for (const item of summarizedData) {
            for (const prefixItem of item.prefixItems) {
                if (!prefixOwners.has(prefixItem.prefix)) {
                    prefixOwners.set(prefixItem.prefix, []);
                }
                prefixOwners.get(prefixItem.prefix).push({
                    country: item.country,
                    operator: item.operator
                });
            }
        }

        // Find direct conflicts (same exact prefix)
        const directConflicts = new Map();
        for (const [prefix, owners] of prefixOwners) {
            if (owners.length > 1) {
                directConflicts.set(prefix, owners);
            }
        }

        // Find overlap conflicts (one prefix is a subset of another from different operator)
        const overlapConflicts = new Map();
        const allPrefixes = Array.from(prefixOwners.keys()).sort((a, b) => a.length - b.length);

        for (let i = 0; i < allPrefixes.length; i++) {
            const shorter = allPrefixes[i];
            const shorterOwners = prefixOwners.get(shorter);

            for (let j = i + 1; j < allPrefixes.length; j++) {
                const longer = allPrefixes[j];
                if (longer.startsWith(shorter)) {
                    const longerOwners = prefixOwners.get(longer);

                    // Check if they belong to different operators
                    for (const sOwner of shorterOwners) {
                        for (const lOwner of longerOwners) {
                            if (sOwner.country !== lOwner.country || sOwner.operator !== lOwner.operator) {
                                const key = `${shorter}|${longer}`;
                                if (!overlapConflicts.has(key)) {
                                    overlapConflicts.set(key, {
                                        shorter,
                                        longer,
                                        shorterOwners: [],
                                        longerOwners: []
                                    });
                                }
                                const conflict = overlapConflicts.get(key);
                                if (!conflict.shorterOwners.some(o => o.country === sOwner.country && o.operator === sOwner.operator)) {
                                    conflict.shorterOwners.push(sOwner);
                                }
                                if (!conflict.longerOwners.some(o => o.country === lOwner.country && o.operator === lOwner.operator)) {
                                    conflict.longerOwners.push(lOwner);
                                }
                            }
                        }
                    }
                }
            }
        }

        return { directConflicts, overlapConflicts, prefixOwners };
    }

    function generatePrefixesForBase(base, ranges) {
        // Returns array of {prefix, nodeType, nodeId, vendor}
        const prefixes = [];

        for (const range of ranges) {
            const { snStart, snStop, nodeType, nodeId, vendor } = range;
            const metadata = { nodeType, nodeId, vendor };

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

    function minimizePrefixesWithMetadata(prefixItems) {
        // Group by prefix to handle duplicates - keep all metadata
        const byPrefix = new Map();
        for (const item of prefixItems) {
            if (!byPrefix.has(item.prefix)) {
                byPrefix.set(item.prefix, []);
            }
            byPrefix.get(item.prefix).push(item);
        }

        // Sort prefixes by length (shortest first), then alphabetically
        const sortedPrefixes = Array.from(byPrefix.keys()).sort((a, b) => {
            if (a.length !== b.length) return a.length - b.length;
            return a.localeCompare(b);
        });

        // Remove prefixes that are subsumed by shorter ones
        const keptPrefixes = [];
        for (const prefix of sortedPrefixes) {
            let isSubsumed = false;
            for (const existing of keptPrefixes) {
                if (prefix.startsWith(existing)) {
                    isSubsumed = true;
                    break;
                }
            }
            if (!isSubsumed) {
                keptPrefixes.push(prefix);
            }
        }

        // Build result with metadata from kept prefixes
        const result = [];
        for (const prefix of keptPrefixes) {
            const items = byPrefix.get(prefix);
            // If multiple items have the same prefix, pick the first one with the most metadata
            const best = items.reduce((a, b) => {
                const aScore = (a.nodeType ? 1 : 0) + (a.nodeId ? 1 : 0) + (a.vendor ? 1 : 0);
                const bScore = (b.nodeType ? 1 : 0) + (b.nodeId ? 1 : 0) + (b.vendor ? 1 : 0);
                return bScore > aScore ? b : a;
            });
            result.push(best);
        }

        return result;
    }

    function displayResults(file, recordCount, summarizedData) {
        const { directConflicts, overlapConflicts } = findConflicts(summarizedData);

        let totalPrefixes = summarizedData.reduce((sum, d) => sum + d.prefixItems.length, 0);

        // Stats bar
        let html = '<div class="stats-bar">';
        html += `<div class="stat-item">File: <span class="stat-value">${escapeHTML(file.name)}</span></div>`;
        html += '<div class="stat-divider"></div>';
        html += `<div class="stat-item">Records: <span class="stat-value">${recordCount.toLocaleString()}</span></div>`;
        html += '<div class="stat-divider"></div>';
        html += `<div class="stat-item">Operators: <span class="stat-value">${summarizedData.length.toLocaleString()}</span></div>`;
        html += '<div class="stat-divider"></div>';
        html += `<div class="stat-item">Prefixes: <span class="stat-value">${totalPrefixes.toLocaleString()}</span></div>`;

        // Conflict badges
        if (directConflicts.size > 0 || overlapConflicts.size > 0) {
            html += '<div class="stat-divider"></div>';
            html += '<div class="conflict-badges">';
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
        html += '<input type="text" id="filterPrefix" placeholder="Filter by Prefix (e.g. 441onal...)">';
        html += '<button id="clearFilters">Clear</button>';
        html += '</div>';
        html += '<span id="filteredCount" class="filtered-count"></span>';
        html += '</div>';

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
        html += '<th class="sortable" data-sort="status">Status <span class="sort-icon"></span></th>';
        html += '</tr></thead>';
        html += '<tbody>';

        const outputData = [];

        for (const item of summarizedData) {
            for (const prefixItem of item.prefixItems) {
                const isDirectConflict = directConflicts.has(prefixItem.prefix);
                const isOverlapConflict = !isDirectConflict && conflictingPrefixes.has(prefixItem.prefix);
                const status = isDirectConflict ? 'DUPLICATE' : (isOverlapConflict ? 'OVERLAP' : 'OK');

                outputData.push({
                    country: item.country,
                    operator: item.operator,
                    prefix: prefixItem.prefix,
                    nodeType: prefixItem.nodeType || '',
                    nodeId: prefixItem.nodeId || '',
                    vendor: prefixItem.vendor || '',
                    status: status
                });
            }
        }

        // Sort by prefix by default
        outputData.sort((a, b) => a.prefix.localeCompare(b.prefix));

        // Render initial table rows
        for (const row of outputData) {
            const isDirectConflict = directConflicts.has(row.prefix);
            const isOverlapConflict = !isDirectConflict && conflictingPrefixes.has(row.prefix);
            const rowClass = isDirectConflict ? 'conflict-row-direct' : (isOverlapConflict ? 'conflict-row-overlap' : '');
            const statusClass = row.status === 'OK' ? 'status-ok' : (row.status === 'DUPLICATE' ? 'status-duplicate' : 'status-overlap');

            html += `<tr class="${rowClass}">
                <td>${escapeHTML(row.country)}</td>
                <td>${escapeHTML(row.operator)}</td>
                <td><code>${escapeHTML(row.prefix)}</code></td>
                <td>${escapeHTML(row.nodeType)}</td>
                <td>${escapeHTML(row.nodeId)}</td>
                <td>${escapeHTML(row.vendor)}</td>
                <td><span class="${statusClass}">${row.status}</span></td>
            </tr>`;
        }

        html += '</tbody></table>';
        html += '</div>';

        output.innerHTML = html;

        // Store output data for filtering and sorting
        window.allOutputData = outputData;
        window.directConflicts = directConflicts;
        window.conflictingPrefixes = conflictingPrefixes;
        window.currentSort = { field: 'prefix', direction: 'asc' };

        // Add event listeners for download buttons
        document.getElementById('downloadCSV').addEventListener('click', () => downloadCSV(getFilteredData()));
        document.getElementById('downloadJSON').addEventListener('click', () => downloadJSON(getFilteredData()));

        // Add event listeners for search filters
        const filterCountry = document.getElementById('filterCountry');
        const filterOperator = document.getElementById('filterOperator');
        const filterPrefix = document.getElementById('filterPrefix');
        const clearFilters = document.getElementById('clearFilters');

        const applyFilters = () => {
            const countryFilter = filterCountry.value.toLowerCase();
            const operatorFilter = filterOperator.value.toLowerCase();
            const prefixFilter = filterPrefix.value;

            let filtered = window.allOutputData.filter(row => {
                const matchCountry = !countryFilter || row.country.toLowerCase().includes(countryFilter);
                const matchOperator = !operatorFilter || row.operator.toLowerCase().includes(operatorFilter);
                // Prefix filter: show rows where either the filter starts with the prefix OR the prefix starts with the filter
                const matchPrefix = !prefixFilter || row.prefix.startsWith(prefixFilter) || prefixFilter.startsWith(row.prefix);
                return matchCountry && matchOperator && matchPrefix;
            });

            // Apply current sort
            const { field, direction } = window.currentSort || { field: 'prefix', direction: 'asc' };
            const multiplier = direction === 'asc' ? 1 : -1;

            filtered = [...filtered].sort((a, b) => {
                let aVal = a[field];
                let bVal = b[field];

                // Custom sort order for status: DUPLICATE, OVERLAP, OK
                if (field === 'status') {
                    const statusOrder = { 'DUPLICATE': 0, 'OVERLAP': 1, 'OK': 2 };
                    return (statusOrder[aVal] - statusOrder[bVal]) * multiplier;
                }

                return aVal.localeCompare(bVal) * multiplier;
            });

            updateTable(filtered);
        };

        filterCountry.addEventListener('input', applyFilters);
        filterOperator.addEventListener('input', applyFilters);
        filterPrefix.addEventListener('input', applyFilters);

        clearFilters.addEventListener('click', () => {
            filterCountry.value = '';
            filterOperator.value = '';
            filterPrefix.value = '';
            applyFilters();
        });

        // Add toggle functionality for collapsible sections
        const toggleDirectConflicts = document.getElementById('toggleDirectConflicts');
        const toggleOverlapConflicts = document.getElementById('toggleOverlapConflicts');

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
        const scrollToDirectConflicts = document.getElementById('scrollToDirectConflicts');
        const scrollToOverlapConflicts = document.getElementById('scrollToOverlapConflicts');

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

        let data = window.allOutputData;

        // Apply filters
        if (filterCountry || filterOperator || filterPrefix) {
            data = data.filter(row => {
                const matchCountry = !filterCountry || row.country.toLowerCase().includes(filterCountry);
                const matchOperator = !filterOperator || row.operator.toLowerCase().includes(filterOperator);
                // Prefix filter: show rows where either the filter starts with the prefix OR the prefix starts with the filter
                const matchPrefix = !filterPrefix || row.prefix.startsWith(filterPrefix) || filterPrefix.startsWith(row.prefix);
                return matchCountry && matchOperator && matchPrefix;
            });
        }

        // Apply sorting
        const { field, direction } = window.currentSort || { field: 'prefix', direction: 'asc' };
        const multiplier = direction === 'asc' ? 1 : -1;

        data = [...data].sort((a, b) => {
            let aVal = a[field];
            let bVal = b[field];

            // Custom sort order for status: DUPLICATE, OVERLAP, OK
            if (field === 'status') {
                const statusOrder = { 'DUPLICATE': 0, 'OVERLAP': 1, 'OK': 2 };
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
            const isDirectConflict = window.directConflicts.has(row.prefix);
            const isOverlapConflict = !isDirectConflict && window.conflictingPrefixes.has(row.prefix);
            const rowClass = isDirectConflict ? 'conflict-row-direct' : (isOverlapConflict ? 'conflict-row-overlap' : '');
            const statusClass = row.status === 'OK' ? 'status-ok' : (row.status === 'DUPLICATE' ? 'status-duplicate' : 'status-overlap');

            html += `<tr class="${rowClass}">
                <td>${escapeHTML(row.country)}</td>
                <td>${escapeHTML(row.operator)}</td>
                <td><code>${escapeHTML(row.prefix)}</code></td>
                <td>${escapeHTML(row.nodeType)}</td>
                <td>${escapeHTML(row.nodeId)}</td>
                <td>${escapeHTML(row.vendor)}</td>
                <td><span class="${statusClass}">${row.status}</span></td>
            </tr>`;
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

        let csv = 'Country,Operator,Prefix,Node Type,Node ID,Vendor,Status\n';
        for (const row of data) {
            const country = row.country.replace(/"/g, '""');
            const operator = row.operator.replace(/"/g, '""');
            const nodeType = (row.nodeType || '').replace(/"/g, '""');
            const nodeId = (row.nodeId || '').replace(/"/g, '""');
            const vendor = (row.vendor || '').replace(/"/g, '""');
            csv += `"${country}","${operator}","${row.prefix}","${nodeType}","${nodeId}","${vendor}","${row.status}"\n`;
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
