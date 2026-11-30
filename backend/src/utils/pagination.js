'use strict';

const { z } = require('zod');

/** Campos de paginación reutilizables en los esquemas de consulta. */
const paginationFields = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const offsetOf = ({ page, pageSize }) => (page - 1) * pageSize;

function pageResult(items, total, { page, pageSize }) {
  return { items, page, pageSize, total };
}

/** Escapa los comodines de LIKE para que la búsqueda sea literal (ESCAPE '!'). */
const escapeLike = (text) => text.replace(/[!%_]/g, (c) => `!${c}`);

module.exports = { paginationFields, offsetOf, pageResult, escapeLike };
