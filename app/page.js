import Showroom from "@/components/showroom/Showroom";
import { WorkGallery } from "@/components/ui/work-gallery";
import { ProductShowcase } from "@/components/ui/product-showcase";
import { ProductsGrid } from "@/components/ui/products-grid";
import { Branches } from "@/components/ui/branches";

export default function Home() {
  return (
    <>
      <Showroom />
      <WorkGallery />
      <ProductShowcase />
      <ProductsGrid />
      <Branches />
    </>
  );
}
