import React, { useMemo } from 'react';
import { WorkOrder } from '../../types';
import { useWorkshop } from '../../context/WorkshopContext';
import { PrintPreviewModal } from '../modals/PrintPreviewModal';
import { buildWorkOrderDocumentHtml } from '../../utils/printDocument';

interface PrintableWorkOrderProps {
  workOrder: WorkOrder;
  isOpen: boolean;
  onClose: () => void;
  onConfirmPrint?: () => void;
}

export const PrintableWorkOrder: React.FC<PrintableWorkOrderProps> = ({
  workOrder,
  isOpen,
  onClose,
  onConfirmPrint,
}) => {
  const { settings } = useWorkshop();

  const htmlDocument = useMemo(
    () => buildWorkOrderDocumentHtml(workOrder, settings),
    [workOrder, settings]
  );

  return (
    <PrintPreviewModal
      isOpen={isOpen}
      onClose={onClose}
      title={`معاينة كارت الصيانة - ${workOrder.id}`}
      htmlDocument={htmlDocument}
      pdfFileName={`work-order-${workOrder.id}.pdf`}
      onConfirmPrint={onConfirmPrint}
    />
  );
};
