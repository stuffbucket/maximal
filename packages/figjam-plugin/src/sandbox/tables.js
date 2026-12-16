var tablesDomain = (function () {
  tool("create_table",
    "Create a FigJam table. Pass rows (array of rows of cell strings) to fill it; the first row is styled as a header unless header is false.",
    {
      rows: arr(arr(str()), "Cell text, row by row."),
      numRows: int("Size of an empty table (ignored when rows is given)."),
      numColumns: int(),
      header: bool("Style the first row as a header (default true when rows has 2+ rows)."),
      headerColor: str("Table preset or hex (default black): " + Object.keys(TABLE).join(", ") + "."),
      fill: str("Table background (preset or hex)."),
      columnWidths: arr(num(), "Widths per column."),
      textStyle: str("Type ramp role for the cells (see type_ramp), e.g. body or caption."),
      headerTextStyle: str("Type ramp role for the header row (default: textStyle), e.g. label or subhead."),
      name: str(),
      sectionId: SECTION_ID,
      x: X,
      y: Y,
    }, [],
    async function (input) {
      var rows = Array.isArray(input.rows) ? input.rows : undefined
      var nr = rows ? rows.length : Number(input.numRows) || 2
      var nc = rows ? Math.max.apply(null, rows.map(function (r) { return Array.isArray(r) ? r.length : 1 })) : Number(input.numColumns) || 2
      if (nr < 1 || nc < 1) throw new Error("A table needs at least one row and one column.")
      if (nr * nc > 1000) throw new Error("At most 1000 cells per table.")
      var table = figma.createTable(nr, nc)
      if (input.name) table.name = String(input.name)
      if (input.fill) table.fills = [solid(input.fill, TABLE, "fill")]
      await loadTextFont(table.cellAt(0, 0).text)
      if (rows) {
        for (var r = 0; r < nr; r++) {
          for (var c = 0; c < nc; c++) {
            var value = Array.isArray(rows[r]) ? rows[r][c] : c === 0 ? rows[r] : ""
            var cellText = table.cellAt(r, c).text
            if (value !== undefined && value !== null && value !== "") {
              await loadTextFont(cellText)
              cellText.characters = String(value)
            }
          }
        }
      }
      var header = typeof input.header === "boolean" ? input.header : Boolean(rows && nr > 1)
      var tableRamp
      if (input.textStyle || input.headerTextStyle) {
        var bodyOpts = input.textStyle ? await resolveTextOptions({ textStyle: input.textStyle }, "TABLE") : undefined
        var headOpts = header && (input.headerTextStyle || input.textStyle) ? await resolveTextOptions({ textStyle: input.headerTextStyle || input.textStyle }, "TABLE") : undefined
        for (var tr = 0; tr < nr; tr++) {
          var to = tr === 0 && header ? headOpts : bodyOpts
          if (!to) continue
          for (var tc = 0; tc < nc; tc++) await styleWhole(table.cellAt(tr, tc).text, rampOpts(to))
        }
        tableRamp = {}
        if (bodyOpts) tableRamp.cells = bodyOpts.__ramp
        if (headOpts) tableRamp.header = headOpts.__ramp
      }
      if (header) styleRow(table, 0, input.headerColor || "black")
      if (Array.isArray(input.columnWidths)) {
        for (var w = 0; w < input.columnWidths.length && w < nc; w++) if (input.columnWidths[w]) table.resizeColumn(w, input.columnWidths[w])
      }
      await place(table, input)
      var td = describe(table)
      if (tableRamp) td.ramp = tableRamp
      return td
    })

  function styleRow(table, row, color) {
    var paint = solid(color, TABLE, "fill")
    var preset = isHex(color) ? undefined : pick(TABLE, color)
    for (var c = 0; c < table.numColumns; c++) {
      var cell = table.cellAt(row, c)
      cell.fills = [paint]
      if (preset) cell.text.fills = [{ type: "SOLID", color: preset.text }]
    }
  }

  // Numeric value of a cell, or null: tolerates thousands separators, currency and %.
  function cellNumber(s) {
    var t = String(s).replace(/[,\s$\u20ac\u00a3%]/g, "")
    if (t === "" || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null
    return Number(t)
  }

  // Indices of `values` in sorted order: numbers numerically (before text),
  // text naturally, empty cells always last, stable.
  function sortOrder(values, desc) {
    var idx = values.map(function (_, i) { return i })
    var sign = desc ? -1 : 1
    idx.sort(function (i, j) {
      var a = String(values[i] === undefined || values[i] === null ? "" : values[i]).trim()
      var b = String(values[j] === undefined || values[j] === null ? "" : values[j]).trim()
      if (!a || !b) return (!a && !b) ? i - j : (!a ? 1 : -1)
      var na = cellNumber(a)
      var nb = cellNumber(b)
      var cmp
      if (na !== null && nb !== null) cmp = na - nb
      else if (na !== null) cmp = -1
      else if (nb !== null) cmp = 1
      else cmp = a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
      return cmp ? cmp * sign : i - j
    })
    return idx
  }

  function sortTableRows(table, sortBy) {
    var col = Number(sortBy.col)
    if (!(col >= 0 && col < table.numColumns)) throw new Error("sortBy.col " + sortBy.col + " is outside the table (0–" + (table.numColumns - 1) + ").")
    var start = sortBy.header === false ? 0 : 1
    var vals = []
    for (var r = start; r < table.numRows; r++) vals.push(table.cellAt(r, col).text.characters)
    var order = sortOrder(vals, Boolean(sortBy.desc))
    var cur = vals.map(function (_, i) { return i })
    for (var pos = 0; pos < order.length; pos++) {
      var from = cur.indexOf(order[pos])
      if (from === pos) continue
      table.moveRow(from + start, pos + start)
      cur.splice(pos, 0, cur.splice(from, 1)[0])
    }
  }

  // Zero-based row/column index check; allowEnd admits numRows/numColumns (append).
  function tableIndex(table, value, axis, allowEnd) {
    var n = axis === "row" ? table.numRows : table.numColumns
    var i = Number(value)
    var max = allowEnd ? n : n - 1
    if (value === undefined || value === null || value === "" || Math.floor(i) !== i || i < 0 || i > max) {
      throw toolError("bad_input", axis + " " + value + " is outside the table (0–" + max + ").")
    }
    return i
  }

  // Insert count rows/columns next to `at`: where above/below (rows) or left/right (columns).
  function tableAdd(table, spec, axis) {
    if (typeof spec === "number") spec = { at: spec, where: axis === "row" ? "above" : "left" }
    var at = tableIndex(table, spec.at, axis)
    var where = String(spec.where || (axis === "row" ? "below" : "right")).toLowerCase()
    var ok = axis === "row" ? ["above", "below"] : ["left", "right"]
    if (ok.indexOf(where) < 0) throw toolError("bad_input", axis + " where must be " + ok.join(" or ") + ".")
    var before = where === "above" || where === "left"
    var count = clamp(spec.count, 1, 50, 1)
    for (var i = 0; i < count; i++) {
      if (axis === "row") table.insertRow(before ? at : at + 1)
      else table.insertColumn(before ? at : at + 1)
    }
  }

  // Delete rows/columns (an index or a list), highest first so indices stay valid.
  function tableDelete(table, list, axis) {
    var n = axis === "row" ? table.numRows : table.numColumns
    var idx = []
    ;(Array.isArray(list) ? list : [list]).forEach(function (v) {
      var i = tableIndex(table, v, axis)
      if (idx.indexOf(i) < 0) idx.push(i)
    })
    if (idx.length >= n) throw toolError("bad_input", "Can't delete every " + axis + "; delete the table instead.")
    idx.sort(function (a, b) { return b - a })
    for (var k = 0; k < idx.length; k++) {
      if (axis === "row") table.removeRow(idx[k])
      else table.removeColumn(idx[k])
    }
    return idx
  }

  // Move one row/column: {from, to} or {from, direction: up|down|left|right, by?}.
  function tableMove(table, m, axis) {
    var from = tableIndex(table, m.from, axis)
    var to = m.to
    if (m.direction) {
      var d = String(m.direction).toLowerCase()
      var sign = d === "up" || d === "left" ? -1 : d === "down" || d === "right" ? 1 : 0
      if (!sign || (axis === "row" ? (d === "left" || d === "right") : (d === "up" || d === "down"))) {
        throw toolError("bad_input", axis + " direction must be " + (axis === "row" ? "up or down" : "left or right") + ".")
      }
      to = from + sign * Math.max(1, Math.floor(Number(m.by) || 1))
      var n = axis === "row" ? table.numRows : table.numColumns
      if (to < 0 || to >= n) throw toolError("bad_input", axis + " " + from + " is already at the " + (sign < 0 ? (axis === "row" ? "top" : "left edge") : (axis === "row" ? "bottom" : "right edge")) + ".")
    }
    to = tableIndex(table, to, axis)
    if (to === from) return
    if (axis === "row") table.moveRow(from, to)
    else table.moveColumn(from, to)
  }

  // Structure edits in a fixed order: inserts, deletes, moves, resizes.
  function tableStructure(table, input) {
    if (typeof input.insertRow === "number") table.insertRow(tableIndex(table, input.insertRow, "row", true))
    if (typeof input.insertColumn === "number") table.insertColumn(tableIndex(table, input.insertColumn, "column", true))
    if (input.addRow !== undefined) tableAdd(table, input.addRow, "row")
    if (input.addColumn !== undefined) tableAdd(table, input.addColumn, "column")
    var rows = [].concat(input.removeRow === undefined ? [] : input.removeRow, input.deleteRow === undefined ? [] : input.deleteRow)
    if (rows.length) tableDelete(table, rows, "row")
    var cols = [].concat(input.removeColumn === undefined ? [] : input.removeColumn, input.deleteColumn === undefined ? [] : input.deleteColumn)
    if (cols.length) tableDelete(table, cols, "column")
    if (input.moveRow) tableMove(table, input.moveRow, "row")
    if (input.moveColumn) tableMove(table, input.moveColumn, "column")
    if (input.resizeRow) table.resizeRow(tableIndex(table, input.resizeRow.index, "row"), input.resizeRow.height)
    if (input.resizeColumn) table.resizeColumn(tableIndex(table, input.resizeColumn.index, "column"), input.resizeColumn.width)
  }

  var INDEXES = { type: ["integer", "array"], items: { type: "integer" } }

  tool("edit_table",
    "Change a table (FigJam's row/column menus): addRow {at, where: above|below, count?}, addColumn {at, where: left|right}, moveRow {from, to} or {from, direction: up|down}, moveColumn {from, direction: left|right}, deleteRow/deleteColumn (index or list; destructive), resize; cell text and colors, table fill, clearCell (destructive), sortBy (header kept). Merge cells is NOT possible: the plugin API has no cell-merge call. Indices are zero-based; structure changes run first (inserts, deletes, moves, resizes), then rows, cells, clearCell, sortBy, headerColor.",
    {
      id: str(),
      insertRow: int("Insert a row before this index (numRows appends)."),
      insertColumn: int("Insert a column before this index."),
      addRow: obj({ at: int("Reference row."), where: str("above or below (default below)."), count: int("Default 1.") }, "Add row above/below."),
      addColumn: obj({ at: int("Reference column."), where: str("left or right (default right)."), count: int("Default 1.") }, "Add column left/right."),
      removeRow: INDEXES,
      removeColumn: INDEXES,
      deleteRow: { type: ["integer", "array"], items: { type: "integer" }, description: "Delete row(s) (destructive)." },
      deleteColumn: { type: ["integer", "array"], items: { type: "integer" }, description: "Delete column(s) (destructive)." },
      moveRow: obj({ from: int(), to: int(), direction: str("up or down (instead of to)."), by: int("Steps for direction (default 1).") }),
      moveColumn: obj({ from: int(), to: int(), direction: str("left or right (instead of to)."), by: int() }),
      resizeRow: obj({ index: int(), height: num() }),
      resizeColumn: obj({ index: int(), width: num() }),
      rows: arr(arr(str()), "Set cell text from the top-left; grows the table if needed."),
      cells: arr(obj({ row: int(), col: int(), text: str(), fill: str("Preset or hex."), textColor: str("Hex.") }), "Per-cell edits."),
      headerColor: str("Restyle row 0 as a header with this preset or hex."),
      fill: str("Table background (preset or hex)."),
      sortBy: obj({ col: int("Zero-based column."), desc: bool("Descending (default ascending)."), header: bool("Keep row 0 in place as a header (default true).") }, "Sort rows by a column's text: numbers compare numerically (1,234 / $5 / 40%), other text naturally (item2 < item10), empty cells last. Rows move whole (cell colors go with them)."),
      clearCell: arr(obj({ row: int(), col: int() }), "Delete the content of these cells (destructive: needs expect or confirm)."),
    }, ["id"],
    async function (input) {
      var table = await getNode(input.id)
      if (table.type !== "TABLE") throw new Error("Node " + input.id + " is a " + table.type + ", not a TABLE.")
      tableStructure(table, input)
      if (input.fill) table.fills = [solid(input.fill, TABLE, "fill")]
      if (Array.isArray(input.rows)) {
        for (var r = 0; r < input.rows.length; r++) {
          while (table.numRows <= r) table.insertRow(table.numRows)
          var row = Array.isArray(input.rows[r]) ? input.rows[r] : [input.rows[r]]
          for (var c = 0; c < row.length; c++) {
            while (table.numColumns <= c) table.insertColumn(table.numColumns)
            var t = table.cellAt(r, c).text
            await loadTextFont(t)
            t.characters = String(row[c] === undefined || row[c] === null ? "" : row[c])
          }
        }
      }
      if (Array.isArray(input.cells)) {
        for (var i = 0; i < input.cells.length; i++) {
          var e = input.cells[i]
          if (e.row >= table.numRows || e.col >= table.numColumns) throw new Error("No cell at row " + e.row + ", col " + e.col + ".")
          var cell = table.cellAt(e.row, e.col)
          if (typeof e.text === "string") {
            await loadTextFont(cell.text)
            cell.text.characters = e.text
          }
          if (e.fill) {
            cell.fills = [solid(e.fill, TABLE, "fill")]
            if (!e.textColor && !isHex(e.fill)) {
              await loadTextFont(cell.text)
              cell.text.fills = [{ type: "SOLID", color: pick(TABLE, e.fill).text }]
            }
          }
          if (e.textColor) {
            await loadTextFont(cell.text)
            cell.text.fills = [solid(e.textColor)]
          }
        }
      }
      if (Array.isArray(input.clearCell)) {
        for (var cc = 0; cc < input.clearCell.length; cc++) {
          var ce = input.clearCell[cc]
          if (!(ce.row < table.numRows && ce.col < table.numColumns)) throw new Error("No cell at row " + ce.row + ", col " + ce.col + ".")
          var ct = table.cellAt(ce.row, ce.col).text
          await loadTextFont(ct)
          ct.characters = ""
        }
      }
      if (input.sortBy) sortTableRows(table, input.sortBy)
      if (input.headerColor) {
        for (var hc = 0; hc < table.numColumns; hc++) await loadTextFont(table.cellAt(0, hc).text)
        styleRow(table, 0, input.headerColor)
      }
      return detail(table, 0)
    })

  return {
    sortOrder: sortOrder,
    sortTableRows: sortTableRows,
    tableStructure: tableStructure,
  }
})()
var sortOrder = tablesDomain.sortOrder
var sortTableRows = tablesDomain.sortTableRows
var tableStructure = tablesDomain.tableStructure
