// VITE_* options are public storefront copy, never credentials.
export const config = {
  shopName: import.meta.env.VITE_GALLERY_NAME || 'Galerie',
  contactEmail: import.meta.env.VITE_GALLERY_CONTACT_EMAIL || '',
  contactPhone: import.meta.env.VITE_GALLERY_CONTACT_PHONE || '',
  address: import.meta.env.VITE_GALLERY_ADDRESS || 'Paris, France',
  instagram: import.meta.env.VITE_GALLERY_INSTAGRAM || '',
  currency: 'EUR',
}
