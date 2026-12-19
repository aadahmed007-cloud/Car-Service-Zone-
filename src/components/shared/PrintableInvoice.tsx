import React, { useMemo } from 'react';
import { Invoice } from '../../types';
import { useWorkshop } from '../../context/WorkshopContext';
import { PrintPreviewModal } from '../modals/PrintPreviewModal';
import { buildInvoiceDocumentHtml } from '../../utils/printDocument';

interface PrintableInvoiceProps {
  invoice: Invoice;
  isOpen: boolean;
  onClose: () => void;
  onConfirmPrint?: () => void;
}

export const PrintableInvoice: React.FC<PrintableInvoiceProps> = ({
  invoice,
  isOpen,
  onClose,
  onConfirmPrint,
}) => {
  const { settings } = useWorkshop();

  const htmlDocument = useMemo(
    () => buildInvoiceDocumentHtml(invoice, settings),
    [invoice, settings]
  );

  return (
    <PrintPreviewModal
      isOpen={isOpen}
      onClose={onClose}
      title={`معاينة الفاتورة - ${invoice.id}`}
      htmlDocument={htmlDocument}
      pdfFileName={`invoice-${invoice.id}.pdf`}
      onConfirmPrint={onConfirmPrint}
    />
  );
};
