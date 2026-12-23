import React, { useEffect, useMemo, useState } from 'react';
import { Invoice } from '../../types';
import { useWorkshop } from '../../context/WorkshopContext';
import { PrintPreviewModal } from '../modals/PrintPreviewModal';
import {
  buildInvoiceDocumentHtml,
  buildThermalReceiptHtml,
  PrintDocumentFormat,
} from '../../utils/printDocument';
import { buildInvoiceWhatsAppMessage } from '../../utils/whatsapp';

interface PrintableInvoiceProps {
  invoice: Invoice;
  isOpen: boolean;
  onClose: () => void;
  onConfirmPrint?: () => void;
  initialFormat?: PrintDocumentFormat;
}

export const PrintableInvoice: React.FC<PrintableInvoiceProps> = ({
  invoice,
  isOpen,
  onClose,
  onConfirmPrint,
  initialFormat = 'a4',
}) => {
  const { settings, workOrders, customers, vehicles, payments, invoiceReturns } = useWorkshop();
  const [format, setFormat] = useState<PrintDocumentFormat>(initialFormat);

  useEffect(() => {
    if (isOpen) {
      setFormat(initialFormat);
    }
  }, [isOpen, initialFormat, invoice.id]);

  const htmlDocument = useMemo(() => {
    const workOrder = invoice.workOrderId
      ? workOrders.find((w) => w.id === invoice.workOrderId) || null
      : null;
    const customer = workOrder
      ? customers.find((c) => c.id === workOrder.customerId) || null
      : customers.find((c) => c.name === invoice.customerName) || null;
    const vehicle = workOrder
      ? vehicles.find((v) => v.id === workOrder.vehicleId) || null
      : vehicles.find((v) => v.plateNumber === invoice.plateNumber) || null;
    const invoicePayments = payments.filter((p) => p.invoiceId === invoice.id);
    const returns = invoiceReturns.filter((r) => r.invoiceId === invoice.id);

    const extras = {
      workOrder,
      customer,
      vehicle,
      payments: invoicePayments,
      returns,
    };

    return format === 'thermal80'
      ? buildThermalReceiptHtml(invoice, settings, extras)
      : buildInvoiceDocumentHtml(invoice, settings, extras);
  }, [invoice, settings, workOrders, customers, vehicles, payments, invoiceReturns, format]);

  return (
    <PrintPreviewModal
      isOpen={isOpen}
      onClose={onClose}
      title={
        format === 'thermal80'
          ? `إيصال حراري 80mm - ${invoice.id}`
          : `معاينة الفاتورة - ${invoice.id}`
      }
      htmlDocument={htmlDocument}
      pdfFileName={
        format === 'thermal80'
          ? `receipt-80mm-${invoice.id}.pdf`
          : `invoice-${invoice.id}.pdf`
      }
      shareText={buildInvoiceWhatsAppMessage(invoice, settings)}
      printFormat={format}
      onFormatChange={setFormat}
      onConfirmPrint={onConfirmPrint}
    />
  );
};

