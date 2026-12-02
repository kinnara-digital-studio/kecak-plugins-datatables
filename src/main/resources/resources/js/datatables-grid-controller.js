/**
 * DataTables Grid Controller
 * Updated to support Section Visibility and Composite Meta Lookup
 * @author: tiyojati
 */
(function () {
    if (window.DataTablesGridController) return;

    window.DataTablesGridController = {
        /* ================= STATE ================= */
        table: null,
        tableEl: null,
        FIELD_META: {},
        FIELD_MAP: [],
        FIELD_DATA: {},
        elementParamName: null,
        formGridId: null,
        BASE_URL: null,
        CALCULATION_URL: null,
        controlFields: [],
        formDefId: null,
        editingCell: null,

        appId: null,
        appVersion: null,

        isHideAddBtn: false,
        baseColumnMeta: null,
        committedColWidths: [],
        isSyncingWidths: false,

        /* ================= CORE INIT ================= */
        init: function (opts, dataRows) {
            if (!opts || !opts.table) throw new Error('DataTable instance is required');

            this.table            = opts.table;
            this.tableEl          = $(this.table.table().node());
            this.elementId        = opts.elementId;
            this.elementParamName = opts.elementParamName;
            this.formGridId       = opts.formGridId;
            this.FIELD_META       = opts.fieldMeta || {};
            this.formDefId        = opts.formDefId;
            this.BASE_URL         = opts.baseUrl;
            this.CALCULATION_URL  = opts.calculationUrl;
            this.appId            = opts.appId;
            this.appVersion       = opts.appVersion;

            this.FIELD_MAP = opts.fieldMap || this.buildFieldMap(opts.columns);

            this.controlFields = DataTablesFactory.getControlFields(this.FIELD_META);

            this.isHideAddBtn       = opts.isHideAddBtn;
            this.baseColumnMeta     = null;
            this.committedColWidths = [];
            this.isSyncingWidths    = false;

            this.buildFieldData();

            DataTablesCalculationEngine.init({
                fieldMeta: this.FIELD_META,
                baseUrl: this.BASE_URL,
                calculationUrl: this.CALCULATION_URL,
                formDefId: this.formDefId
            });

            this.bindEvents();
            this.bindEmptyState();
            this.captureBaseColumnMeta();

            if (dataRows && dataRows.length > 0) {
                this.loadExistingData(dataRows);
                this.triggerAutoCommit();
            } else {
                this.updateRowCount();
                this.syncColumnWidths();
            }

            this.configButton();
        },

        loadExistingData: function (data) {
            const self = this;
            const processedData = data.map(item => {
                let rowData = {};
                
                if (typeof item === 'string') {
                    try { rowData = JSON.parse(item); } catch (e) { rowData = {}; }
                } else if (item && typeof item.jsonrow === 'string') {
                    try { rowData = JSON.parse(item.jsonrow); } catch (e) { rowData = item; }
                } else {
                    rowData = item;
                }

                Object.keys(self.FIELD_DATA).forEach(field => {
                    if (rowData[field] === undefined || rowData[field] === null || rowData[field] === '') {
                        rowData[field] = self.FIELD_DATA[field];
                    }
                });

                if (window.DataTablesFactory && typeof DataTablesFactory.processVisibility === 'function') {
                    rowData.activeSectionId = DataTablesFactory.processVisibility(rowData, self.FIELD_META);
                }

                return rowData;
            });

            this.table.rows.add(processedData).draw(false);
            this.reindexRows();
            this.updateRowCount();
            this.syncColumnWidths();
        },

        triggerInitialCalculations: function () {
            const self = this;
            const fieldCalculateMap = DataTablesCalculationEngine.fieldCalculateMap;
            if (!this.table) return;

            this.table.rows().every(function (rowIdx) {
                const rowData = this.data();
                const rowIndex = rowIdx;

                self.FIELD_MAP.forEach(field => {
                    if (field && fieldCalculateMap[field]) {
                        self.triggerCalculate(field, rowIndex, rowData);
                    }
                });
            });
        },

        buildFieldMap: function (columns) {
            return (columns || []).map(col => (col && col.name ? col.name : null));
        },

        buildFieldData: function () {
            this.FIELD_DATA = {};
            Object.keys(this.FIELD_META).forEach(key => {
                const meta = this.FIELD_META[key];
                if(meta.type !== 'section'){
                    const fieldId = DataTablesFactory.getCleanFieldId(key, this.FIELD_META);
                    this.FIELD_DATA[fieldId] = (meta.defaultValue !== undefined && meta.defaultValue !== null && meta.defaultValue !== '') ? meta.defaultValue : '';
                }
            });
        },

        /* ================= EVENTS ================= */
        bindEvents: function () {
            const self = this;
            $(document).on('click', '.dt-add-row', () => self.addRow());
            this.tableEl.off('click', '.dt-row-delete');
            this.tableEl.find('tbody')
                .off('click', '.dt-row-delete')
                .on('click', '.dt-row-delete', function (e) {
                    e.stopPropagation();
                    self.deleteRow($(this).closest('tr'));
                })
                .off('click', 'td')
                .off('click', 'td[data-field]')
                .on('click', 'td[data-field]', function (e) {
                    self.onCellClick($(this));
                });
            $(document).on('focusout', '.cell-editor', function () {
                const $editor = $(this);
                const $td = $editor.closest('td');

                if ($td.hasClass('editing')) {
                    const cell = self.table.cell($td);
                    if (!cell || !cell.index()) return;

                    const idx = cell.index();
                    const field = self.FIELD_MAP[idx.column];
                    if (!field) return;

                    self.commit($td, field, idx.row, $editor.val());
                    self.editingCell = null;
                }
            });
            $(document).on('keydown', '.cell-editor', function (e) {
                const $editor = $(this);
                const $td = $editor.closest('td');
                const cell = self.table.cell($td);
                if (!cell || !cell.index()) return;

                const idx = cell.index();
                const field = self.FIELD_MAP[idx.column];
                if (!field) return;

                if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    self.commit($td, field, idx.row, $editor.val());
                    self.editingCell = null;
                    if (e.key === 'Tab') self.focusNextCell($td, e.shiftKey);
                }
                if (e.key === 'Escape') self.cancelEdit($td);
            });
            $(document).on('change', '.cell-editor', function () {
                const $editor = $(this);
                const $td = $editor.closest('td');

                const cell = self.table.cell($td);
                if (!cell || !cell.index()) return;

                const idx = cell.index();
                const field = self.FIELD_MAP[idx.column];

                if (self.controlFields.includes(field)) {
                    debugger;
                    const newValue = $editor.val();
                    const rowData = self.table.row(idx.row).data();

                    const tempRowData = structuredClone(rowData);

                    const activeSection = rowData.activeSectionId;
                    const compositeKey = activeSection ? `${activeSection}.${field}` : field;
                    const meta = self.FIELD_META[compositeKey] || self.FIELD_META[field] || {};

                    let rawValue = newValue;
                    if (meta.formatter || meta.type === 'number') {
                        rawValue = DataTablesFactory.normalizeNumber(newValue);
                    }

                    tempRowData[field] = rawValue;

                    const currentSection = rowData.activeSectionId;
                    const newSectionId = DataTablesFactory.processVisibility(tempRowData, self.FIELD_META);

                    if (newSectionId !== currentSection) {
                        self.commit($td, field, idx.row, newValue);

                        self.editingCell = null;
                    }
                }
            });
            this.table.on('draw.dt column-sizing.dt', () => {
                if (!self.isSyncingWidths) self.syncColumnWidths();
            });
            if (typeof window !== 'undefined' && window.addEventListener) {
                $(window).off(`resize.dtGrid_${this.elementId}`).on(`resize.dtGrid_${this.elementId}`, () => {
                    self.syncColumnWidths();
                });
            }
        },

        /* ================= CONFIG BUTTON ================= */
        configButton: function () {
            const $btnAdd = $('#btnGridAddRow');
            if (this.isHideAddBtn) {
                $btnAdd.remove();
            }
        },

        /* ================= ROW OPERATIONS ================= */
        addRow: function () {
            const emptyData = {
                activeSectionId: null
            };

            Object.keys(this.FIELD_DATA).forEach(field => {
                emptyData[field] = this.FIELD_DATA[field];
            });

            const rowCount = this.table.rows().count();

            if (rowCount > 0) {
                const allData = this.table.rows({ order: 'current' }).data().toArray();
                const lastRowData = allData[allData.length - 1];

                if (lastRowData && lastRowData.activeSectionId) {
                    emptyData.activeSectionId = lastRowData.activeSectionId;
                } else {
                    emptyData.activeSectionId = DataTablesFactory.processVisibility(emptyData, this.FIELD_META);
                }
            } else {
                emptyData.activeSectionId = DataTablesFactory.processVisibility(emptyData, this.FIELD_META);
            }
            
            this.table.row.add(emptyData).draw(false);
            this.reindexRows();
            this.updateRowCount();
            this.syncColumnWidths();
        },

        appendJsonRowMarkup: function (row, rowIndex, existingData) {
            const data = existingData || {};
            const jsonToStore = {};
            Object.keys(this.FIELD_DATA).forEach(field => {
                jsonToStore[field] = data[field] ?? '';
            });

            $(row).append(`
                <td style="display:none;">
                    <textarea name="${this.elementParamName}_jsonrow_${rowIndex}">
                        ${JSON.stringify(jsonToStore)}
                    </textarea>
                </td>
            `);
        },

        deleteRow: function (row) {
            const $row = $(row);
            if (!$row.length) return;

            if (!confirm('Are you sure you want to delete this row?')) return;

            if (this.editingCell && ($row.is(this.editingCell.closest('tr')) || $row.has(this.editingCell).length)) {
                this.editingCell.removeClass('editing');
                this.editingCell = null;
            }
            this.table.row($row).remove().draw(false);
            this.reindexRows();
            this.updateRowCount();
            this.syncColumnWidths();
        },

        /* ================= INLINE EDITING ================= */
        onCellClick: function ($td) {
            if (!$td || !$td.length || !$td.attr('data-field') || $td.hasClass('dt-action-col')) return;
            if (this.editingCell && this.editingCell.is($td)) return;

            if (this.editingCell) {
                const $prevEditor = this.editingCell.find('.cell-editor');
                if ($prevEditor.length) {
                    const prevCell = this.table.cell(this.editingCell);
                    if (prevCell && prevCell.index()) {
                        const prevIdx = prevCell.index();
                        const prevField = this.FIELD_MAP[prevIdx.column];
                        if (prevField) {
                            this.commit(this.editingCell, prevField, prevIdx.row, $prevEditor.val());
                        }
                    }
                }
                this.editingCell = null;
            }

            const idx = this.table.cell($td).index();
            if (!idx) return;

            const field = this.FIELD_MAP[idx.column];
            if (!field) return;

            const rowData = this.table.row(idx.row).data();
            if (!rowData) return;

            const meta = DataTablesFactory.getMetaForField(field, rowData, this.FIELD_META);

            if (!meta || meta.readonly || meta.calculationLoadBinder || meta.isHidden) {
                return;
            }

            if (!this.baseColumnMeta) {
                this.captureBaseColumnMeta();
            }

            const rect = $td[0].getBoundingClientRect ? $td[0].getBoundingClientRect() : { width: 0, height: 0 };
            const cs = (typeof window !== 'undefined' && window.getComputedStyle && $td[0] && $td[0].nodeType === 1)
                ? window.getComputedStyle($td[0])
                : null;
            const borderY = cs ? ((parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)) : 0;
            const initialWidth = rect.width;
            const wrapHeight = Math.max(0, rect.height - borderY);
            const initialGhostText = $td.text();
            const otherRowsMaxWidth = this.getColumnContentWidth(idx.column, $td);

            this.editingCell = $td;
            const value = rowData[field] ?? '';
            
            $td.data('old-value', value).addClass('editing');

            const self = this;
            const $editor = this.buildEditorMarkup(meta.type, value, meta);
            const $ghost = $('<span class="cell-editor-ghost" aria-hidden="true"/>');
            if (initialGhostText) {
                $ghost.text(initialGhostText);
            } else {
                $ghost.hide();
            }

            const $wrap = $('<div class="cell-editor-wrap"/>');
            if (wrapHeight > 0) {
                $wrap.css({ height: `${wrapHeight}px` });
            }
            $wrap.append($ghost).append($editor);
            $td.empty().append($wrap);

            const updateActiveWidth = function (displayText) {
                const neededWidth = displayText ? self.measureTextWidth($ghost, displayText, meta.type) : 0;
                if (self.baseColumnMeta) {
                    self.applyActiveColumnWidth(idx.column, Math.max(otherRowsMaxWidth, neededWidth));
                }
                if (initialWidth > 0 && neededWidth > initialWidth) {
                    $ghost.text(displayText).show();
                } else if (initialGhostText) {
                    $ghost.text(initialGhostText).show();
                } else {
                    $ghost.text('').hide();
                }
            };

            if (meta.type !== 'select') {
                $editor.on('input', function () {
                    updateActiveWidth($(this).val());
                });
            } else {
                $editor.on('change', function () {
                    updateActiveWidth($(this).find('option:selected').text());
                });
            }

            $editor.focus();
            if ($editor.is('input')) $editor.select();
        },

        cancelEdit: function ($td) {
            if (!$td || !$td.hasClass('editing')) return;
            
            const oldValue = $td.data('old-value');
            const idx = this.table.cell($td).index();
            if (!idx) return;

            const field = this.FIELD_MAP[idx.column];
            if (!field) return;

            const rowData = this.table.row(idx.row).data();
            if (!rowData) return;

            const activeSection = rowData.activeSectionId;
            const compositeKey = activeSection ? (activeSection + "." + field) : field;
            
            const meta = this.FIELD_META[compositeKey] || 
                        this.FIELD_META[field] || 
                        Object.values(this.FIELD_META).find(m => m.fieldId === field);

            this.applyValueToCell($td, oldValue, meta);
            this.editingCell = null;
            $td.removeClass('editing');
            this.syncColumnWidths();
        },

        commit: function ($td, field, rowIndex, inputValue) {
            if (!field) return;
            const rowData = this.table.row(rowIndex).data();
            if (!rowData) return;

            const currentSection = rowData.activeSectionId;

            const compositeKey = currentSection ? `${currentSection}.${field}` : field;
            const meta = this.FIELD_META[compositeKey] || this.FIELD_META[field] || {};
            
            let rawValue = (meta.formatter || meta.type === 'number') ? DataTablesFactory.normalizeNumber(inputValue) : inputValue;
            rowData[field] = rawValue;

            if (this.controlFields.includes(field)) {
                const newSectionId = DataTablesFactory.processVisibility(rowData, this.FIELD_META);
                if (newSectionId !== currentSection) {
                    rowData.activeSectionId = newSectionId;
                    this.table.row(rowIndex).data(rowData);
                    this.table.row(rowIndex).invalidate().draw(false);

                    const $row = $(this.table.row(rowIndex).node());
                    const self = this;

                    $row.find('td[data-field]').each(function() {
                        const $cell = $(this);
                        const cellField = $cell.attr('data-field');

                        $cell.attr('data-section', newSectionId);

                        const newCompositeKey = `${newSectionId}.${cellField}`;
                        $cell.attr('data-composite-key', newCompositeKey);

                        const cellMeta = DataTablesFactory.getMetaForField(cellField, rowData, self.FIELD_META);
                        if (cellMeta && cellMeta.type) {
                            $cell.attr('data-type', cellMeta.type);
                        }
                    });

                    this.syncJsonRow(rowIndex, field, rawValue);
                    this.triggerAutofill(field, rowIndex, rawValue, rowData);
                    this.triggerCalculate(field, rowIndex, rowData);
                    this.syncColumnWidths();

                    return;
                }
            }

            this.applyValueToCell($td, rawValue, meta);
            this.syncColumnWidths();
            this.syncJsonRow(rowIndex, field, rawValue);
            this.triggerAutofill(field, rowIndex, rawValue, rowData);
            this.triggerCalculate(field, rowIndex, rowData);
        },

        /* ================= CALCULATION ================= */
        triggerCalculate: async function (field, rowIndex, rowData) {
            const row = this.table.row(rowIndex);
            if (!row || !row.node() || !row.data()) return;

            const newRowData = await DataTablesCalculationEngine.run({
                editedField: field,
                rowData: row.data(),
                newValue: rowData[field]
            });

            if (!newRowData || !row.node() || !row.data()) return;

            row.data(newRowData).invalidate();

            Object.keys(newRowData).forEach(f => {
                this.syncJsonRow(rowIndex, f, newRowData[f]);
            });

            const rowNode = row.node();

            Object.keys(newRowData).forEach(f => {
                const $cell = $(rowNode).find(`td[data-field="${f}"]`);
                if ($cell.length && !$cell.hasClass('editing')) {
                    const meta = DataTablesFactory.getMetaForField(f, newRowData, this.FIELD_META);
                    this.applyValueToCell($cell, newRowData[f], meta);
                }
            });

            this.syncColumnWidths();
        },

        /* ================= AUTOFILL ================= */
        triggerAutofill: function (field, rowIndex, value, rowData) {
            const activeSection = rowData.activeSectionId;
            const meta = DataTablesFactory.getMetaForField(field, rowData, this.FIELD_META);
            const autofill = meta?.autofillLoadBinder;
            if (!autofill || value == null || value === '') return;

            const payload = {
                appId: this.appId,
                appVersion: this.appVersion,
                id: value,
                FIELD_ID: field,
                FORM_ID: this.formDefId,
                SECTION_ID: activeSection || meta.sectionId,
                requestParameter: {}
            };

            const self = this;
            $.ajax({
                url: self.BASE_URL + autofill.serviceUrl,
                type: 'POST',
                contentType: 'application/json',
                data: JSON.stringify(payload),
                success: function (res) {
                    if (!res || typeof res !== 'object') return;
                    const row = self.table.row(rowIndex);
                    if (!row || !row.node() || !row.data()) return;

                    (autofill.fields || []).forEach(map => {
                        const resultValue = res[map.resultField];
                        if (resultValue == null) return;

                        const targetField = map.formField;
                        rowData[targetField] = resultValue;
                        self.syncJsonRow(rowIndex, targetField, resultValue);

                        const rowNode = self.table.row(rowIndex).node();
                        const $cell = $(rowNode).find(`td[data-field="${targetField}"]`);

                        const targetCompositeKey = activeSection ? `${activeSection}_${targetField}` : targetField;
                        const targetMeta = self.FIELD_META[targetCompositeKey] || self.FIELD_META[targetField];

                        if ($cell.length && targetMeta && !$cell.hasClass('editing')) {
                            self.applyValueToCell($cell, resultValue, targetMeta);
                        }

                        self.triggerCalculate(targetField, rowIndex, rowData);
                    });

                    self.syncColumnWidths();
                }
            });
        },

        /* ================= HELPERS ================= */
        syncJsonRow: function (rowIndex, field, value) {
            if (!Object.hasOwn(this.FIELD_DATA, field)) return;

            const rowNode = this.table.row(rowIndex).node();
            const $ta = $(rowNode).find(`textarea[name*="_jsonrow_"]`);
            if (!$ta.length) return;

            try {
                const json = JSON.parse($ta.val());

                json[field] = value;

                Object.keys(json).forEach(k => {
                    if (k.includes(".") && k !== field && !Object.hasOwn(this.FIELD_DATA, k)) {
                        delete json[k];
                    }
                });

                $ta.val(JSON.stringify(json));
                $ta.trigger('change');
            } catch (e) { console.error('failed sync JSON', e); }
        },

        applyValueToCell: function ($cell, value, meta) {
            meta = meta || {};
            let display = value ?? '';
            if (meta.type === 'select') {
                const option = (meta.options || []).find(o => String(o.value) === String(value));
                display = option ? option.label : '';
            } else if (meta.formatter || meta.formatterPlugin) {
                display = DataTablesFactory.formatNumber(value, meta) ?? value ?? '';
            }
            $cell.attr('data-value', value ?? '').html(display).removeClass('editing');
        },

        buildEditorMarkup: function (type, value, meta) {
            const val = value ?? '';
            switch (type) {
                case 'textarea': return $('<textarea class="cell-editor"/>').val(val);
                case 'select':
                    const $s = $('<select class="cell-editor"/>');
                    (meta.options || []).forEach(o => $('<option/>').val(o.value).text(o.label).appendTo($s));
                    return $s.val(val);
                case 'number': return $('<input type="number" step="any" class="cell-editor"/>').val(val);
                default: return $('<input type="text" class="cell-editor"/>').val(val);
            }
        },

        measureTextWidth: function ($el, text, type, extraPad) {
            if (!text) return 0;
            if (!this.$textMeasureEl) {
                this.$textMeasureEl = $('<span/>').css({
                    position: 'fixed',
                    top: '-9999px',
                    left: '-9999px',
                    visibility: 'hidden',
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none'
                }).appendTo('body');
            }

            const cs = (typeof window !== 'undefined' && window.getComputedStyle && $el && $el[0] && $el[0].nodeType === 1)
                ? window.getComputedStyle($el[0])
                : null;

            this.$textMeasureEl.css({
                fontFamily: cs ? cs.fontFamily : 'inherit',
                fontSize: cs ? cs.fontSize : '13px',
                fontWeight: cs ? cs.fontWeight : 'inherit',
                letterSpacing: cs ? cs.letterSpacing : 'normal',
                padding: cs ? cs.padding : '9px 12px'
            }).text(text);

            const measured = this.$textMeasureEl[0].getBoundingClientRect
                ? this.$textMeasureEl[0].getBoundingClientRect().width
                : 0;

            const buffer = (typeof extraPad === 'number') ? extraPad : (type === 'number' ? 22 : 4);
            return measured + buffer;
        },

        getContainerWidth: function () {
            if (!this.tableEl || !this.tableEl.length) return 0;
            const $wrap = this.tableEl.closest('.table-responsive');
            const el = $wrap.length ? $wrap[0] : this.tableEl[0].parentNode;
            return el && el.clientWidth ? el.clientWidth : 0;
        },

        captureBaseColumnMeta: function () {
            const containerWidth = this.getContainerWidth();
            const $ths = this.tableEl.find('thead th');
            if (containerWidth <= 0 || !$ths.length) return false;

            const $tbody = this.tableEl.find('tbody');
            const $dataRows = $tbody.find('tr').filter((_, tr) => !$(tr).find('td.dt-empty').length);
            const hadVisibleRows = $dataRows.length > 0 && $tbody.is(':visible');

            this.isSyncingWidths = true;
            try {
                this.tableEl.removeClass('dt-fixed-layout').css('width', '100%');
                this.tableEl.find('colgroup col').each((i, col) => {
                    const isAction = i >= this.FIELD_MAP.length;
                    if (!isAction) $(col).css('width', '');
                });
                if (hadVisibleRows) $dataRows.hide();

                const rawWidths = [];
                const headerMinWidths = [];
                const fixedWidths = [];

                $ths.each((i, th) => {
                    const $th = $(th);
                    const w = th.getBoundingClientRect ? th.getBoundingClientRect().width : 0;
                    const isAction = i >= this.FIELD_MAP.length;
                    rawWidths.push(w);
                    if (isAction) {
                        const actionW = w > 0 ? w : 40;
                        fixedWidths.push(actionW);
                        headerMinWidths.push(actionW);
                    } else {
                        fixedWidths.push(null);
                        const headerText = $th.text().trim();
                        headerMinWidths.push(headerText ? this.measureTextWidth($th, headerText, 'text', 6) : 40);
                    }
                });

                if (hadVisibleRows) $dataRows.show();

                if (rawWidths.some(w => w <= 0)) return false;

                let flexTotal = 0;
                rawWidths.forEach((w, i) => {
                    if (fixedWidths[i] === null) flexTotal += w;
                });
                if (flexTotal <= 0) return false;

                const flexShares = rawWidths.map((w, i) => (fixedWidths[i] === null ? (w / flexTotal) : 0));

                this.baseColumnMeta = {
                    count: $ths.length,
                    fixedWidths,
                    flexShares,
                    headerMinWidths
                };
                return true;
            } finally {
                this.isSyncingWidths = false;
            }
        },

        getColumnBaseWidths: function () {
            if (!this.baseColumnMeta) return null;
            const meta = this.baseColumnMeta;
            const containerWidth = this.getContainerWidth();
            if (containerWidth <= 0) return null;

            let totalFixed = 0;
            let lastFlexIdx = -1;
            meta.fixedWidths.forEach((fw, i) => {
                if (fw !== null) totalFixed += fw;
                else lastFlexIdx = i;
            });

            const flexAvailable = Math.max(0, containerWidth - totalFixed);
            let usedFlex = 0;

            return meta.fixedWidths.map((fw, i) => {
                if (fw !== null) return fw;
                let w;
                if (i === lastFlexIdx) {
                    w = Math.max(0, flexAvailable - usedFlex);
                } else {
                    w = meta.flexShares[i] * flexAvailable;
                    usedFlex += w;
                }
                return Math.max(w, meta.headerMinWidths[i] || 0);
            });
        },

        getColumnContentWidth: function (colIdx, excludeTd) {
            const self = this;
            let maxW = 0;
            this.table.rows({ order: 'current' }).every(function () {
                const rowNode = this.node();
                if (!rowNode) return;
                const $cell = $(rowNode).children('td').eq(colIdx);
                if (!$cell.length || !$cell.attr('data-field')) return;
                if (excludeTd && $cell.is(excludeTd)) return;

                let w = 0;
                if ($cell.hasClass('editing')) {
                    const $ed = $cell.find('.cell-editor');
                    const $gh = $cell.find('.cell-editor-ghost');
                    if ($ed.length) {
                        const type = $cell.attr('data-type') || 'text';
                        const txt = type === 'select' ? $ed.find('option:selected').text() : $ed.val();
                        w = self.measureTextWidth($gh.length ? $gh : $cell, txt, type);
                    }
                } else if ($cell.find('img, a').length) {
                    w = $cell[0].scrollWidth || 0;
                } else {
                    const txt = $cell.text();
                    w = txt ? self.measureTextWidth($cell, txt, 'text', 2) : 0;
                }

                if (w > maxW) maxW = w;
            });
            return maxW;
        },

        syncColumnWidths: function () {
            if (this.isSyncingWidths) return;
            if (!this.baseColumnMeta && !this.captureBaseColumnMeta()) return;

            const baseWidths = this.getColumnBaseWidths();
            if (!baseWidths) return;

            const colWidths = [];
            this.committedColWidths = [];
            for (let i = 0; i < this.baseColumnMeta.count; i++) {
                const contentW = i < this.FIELD_MAP.length ? this.getColumnContentWidth(i) : 0;
                this.committedColWidths[i] = contentW;
                colWidths.push(Math.max(baseWidths[i], contentW));
            }
            this.applyColumnWidths(colWidths);
        },

        applyActiveColumnWidth: function (colIdx, activeContentWidth) {
            if (!this.baseColumnMeta) return;
            const baseWidths = this.getColumnBaseWidths();
            if (!baseWidths) return;

            const colWidths = baseWidths.map((bw, i) => {
                const contentW = i === colIdx ? activeContentWidth : (this.committedColWidths[i] || 0);
                return Math.max(bw, contentW);
            });
            this.applyColumnWidths(colWidths);
        },

        applyColumnWidths: function (widths) {
            if (!widths || !widths.length) return;
            const $cols = this.tableEl.find('colgroup col');
            const $ths = this.tableEl.find('thead th');
            const totalWidth = widths.reduce((sum, w) => sum + w, 0);
            const containerWidth = this.getContainerWidth();
            const hasOverflow = containerWidth > 0 && totalWidth > containerWidth + 0.5;

            this.isSyncingWidths = true;
            try {
                this.tableEl.addClass('dt-fixed-layout');
                this.tableEl.css('width', hasOverflow ? `${totalWidth}px` : '100%');
                widths.forEach((w, i) => {
                    const px = `${w}px`;
                    if ($cols.eq(i).length) $cols.eq(i).css('width', px);
                    if ($ths.eq(i).length) $ths.eq(i).css('width', px);
                });
            } finally {
                this.isSyncingWidths = false;
            }
        },

        updateRowCount: function () { $('#rowCount').val(this.table.rows().count()); },

        focusNextCell: function ($currentTd, reverse) {
            const self = this;
            const $row = $currentTd.closest('tr');
            const $allCells = $row.find('td');
            const currentIndex = $allCells.index($currentTd);
            let nextIndex = reverse ? currentIndex - 1 : currentIndex + 1;

            while (nextIndex >= 0 && nextIndex < $allCells.length) {
                const $nextTd = $($allCells[nextIndex]);
                const idx = self.table.cell($nextTd).index();
                if (idx) {
                    const field = self.FIELD_MAP[idx.column];
                    const rowData = self.table.row(idx.row).data();
                    const compositeKey = rowData.activeSectionId ? `${rowData.activeSectionId}_${field}` : field;
                    const meta = self.FIELD_META[compositeKey] || self.FIELD_META[field];
                    
                    if (meta && !meta.readonly && !meta.calculationLoadBinder && !meta.isHidden) {
                        setTimeout(() => $nextTd.trigger('click'), 50);
                        return;
                    }
                }
                reverse ? nextIndex-- : nextIndex++;
            }
        },
        
        reindexRows: function () {
            const self = this;
            let newIndex = 0;
            this.table.rows({ order: 'current' }).every(function () {
                const rowData = this.data();
                const $row = $(this.node());
                if (!$row.length || !rowData) return;

                $row.attr('id', `${self.formGridId}_row_${newIndex}`);
                const $ta = $row.find(`textarea[name*="_jsonrow_"]`);
                if ($ta.length === 0) {
                    self.appendJsonRowMarkup($row, newIndex, rowData);
                } else {
                    $ta.attr('name', `${self.elementParamName}_jsonrow_${newIndex}`);
                }
                newIndex++;
            });
        },

        /* ================= EMPTY STATE ================= */
        toggleEmptyState: function (options) {
            const opts = $.extend({
                show: false,
                title: 'Start by adding a row',
                description: 'Add your first row to begin working with this grid.',
                icon: '✨'
            }, options || {});

            if (!this.table) return;

            const $table = $(this.table.table().node());
            const $tbody = $table.find('tbody');
            let $empty = $('#dt-empty-state');

            if ($empty.length === 0) {
                $empty = $('<div id="dt-empty-state" class="dt-empty-state"></div>').hide();
                $table.after($empty);
            }

            if (opts.show) {
                $empty.html(
                    '<div class="dt-empty-box">' +
                    '<span class="dt-empty-icon">' + opts.icon + '</span>' +
                    '<span class="dt-empty-title">' + opts.title + '</span>' +
                    '<span class="dt-empty-desc">' + opts.description + '</span>' +
                    '</div>'
                ).show();
                $tbody.hide();
            } else {
                $empty.hide();
                $tbody.show();
            }
        },

        bindEmptyState: function () {
            var self = this;
            if (!self.table) return;
            function evaluateEmpty() {
                const total = self.table.rows().count();
                self.toggleEmptyState({ show: total === 0 });
            }
            self.table.on('draw.dt', () => evaluateEmpty());
            setTimeout(() => evaluateEmpty(), 0);
        },

        /* ================= AUTO COMMIT (WORKAROUND FORMATTING) ================= */
        triggerAutoCommit: function () {
            const self = this;
            
            setTimeout(() => {
                if (!self.table) return;

                self.table.rows().every(function (rowIdx) {
                    const rowData = this.data();
                    const rowNode = this.node();

                    self.FIELD_MAP.forEach(field => {
                        if (!field) return;

                        const $td = $(rowNode).find(`td[data-field="${field}"]`);
                        
                        if ($td.length) {
                            const currentValue = rowData[field];
                            
                            self.commit($td, field, rowIdx, currentValue);
                        }
                    });
                });
            }, 200);
        }
    };
})();