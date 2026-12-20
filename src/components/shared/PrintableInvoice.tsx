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
  const { settings, workOrders, customers, vehicles } = useWorkshop();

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

    return buildInvoiceDocumentHtml(invoice, settings, {
      workOrder,
      customer,
      vehicle,
    });
  }, [invoice, settings, workOrders, customers, vehicles]);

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
