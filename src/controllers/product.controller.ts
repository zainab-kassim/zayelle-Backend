import { Request, Response } from 'express';
import { supabaseAdmin } from '../config/supabaseAdmin';
import { getCachedRates } from '../utils/getCachedRates';
import { getRate } from '../utils/getRate';
import { getOrSetCache } from '../utils/simpleCache';
import logger from '../middleware/logger';

// product data only changes through direct DB writes (no admin endpoint
// exists), so a few minutes of staleness is a fine tradeoff for cutting
// repeat Supabase round-trips on every page view
const PRODUCTS_CACHE_TTL = 3 * 60 * 1000;

function convertCompareAt(
  compareAt: number | null | undefined,
  rate: number,
): number | null {
  return compareAt ? parseFloat((compareAt * rate).toFixed(2)) : null;
}

// converts a product's per-size price overrides (if any) into the request's currency
function convertSizePrices(
  sizePrices: Record<string, number> | null | undefined,
  rate: number,
): Record<string, number> | null {
  if (!sizePrices) return null;
  return Object.fromEntries(
    Object.entries(sizePrices).map(([size, price]) => [
      size,
      parseFloat((price * rate).toFixed(2)),
    ]),
  );
}

export const GetProducts = async (req: Request, res: Response) => {
  const currency = req.currency;
  const rates = await getCachedRates();
  const rate = getRate(rates, currency);

  const { data: products, error: productError } = await getOrSetCache(
    'products:all',
    PRODUCTS_CACHE_TTL,
    async () =>
      await supabaseAdmin
        .from('products')
        .select(
          'name, slug, description, price, compare_at_price, size, quantity, image, size_prices, collections(slug)',
        )
        .eq('is_active', true),
  );

  if (productError) {
    logger.error(
      {
        productError: {
          message: productError.message,
          details: productError.details,
        },
      },
      'Error fetching products',
    );
    return res.status(500).json({ message: 'Error fetching products' });
  }
  const convertedProducts = products.map((product) => ({
    ...product,
    price: parseFloat((product.price * rate).toFixed(2)),
    // the pre-sale price, shown crossed out; null when not on sale
    compare_at_price: convertCompareAt(product.compare_at_price, rate),
    size_prices: convertSizePrices(product.size_prices, rate),
  }));

  res
    .status(200)
    .json({ message: 'Products fetched successfully', convertedProducts });
};

export const GetProductbyCollectionId = async (req: Request, res: Response) => {
  const currency = req.currency;
  const rates = await getCachedRates();
  const rate = getRate(rates, currency);
  const collectionSlug = req.params.collectionSlug;

  const { data: CollectionId, error: collectionError } = await getOrSetCache(
    `collection-id:${collectionSlug}`,
    PRODUCTS_CACHE_TTL,
    async () =>
      await supabaseAdmin
        .from('collections')
        .select('id')
        .eq('slug', collectionSlug)
        .single(),
  );
  if (collectionError || !CollectionId) {
    logger.error({ collectionError }, 'Collection not found');
    return res.status(404).json({ message: 'Collection not found' });
  }

  const { data: CollectionProducts, error: producterror } = await getOrSetCache(
    `products:collection:${CollectionId.id}`,
    PRODUCTS_CACHE_TTL,
    async () =>
      await supabaseAdmin
        .from('products')
        .select(
          'id,name,slug,description,price,compare_at_price,size,quantity,image,size_prices',
        )
        .eq('collectionid', CollectionId.id)
        .eq('is_active', true),
  );
  if (producterror) {
    logger.error({ producterror }, 'Error fetching products for collection');
    return res.status(500).json({
      message: 'Error fetching products for collection',
    });
  }
  const convertedProductCollection = CollectionProducts.map((collection) => ({
    ...collection,
    price: parseFloat((collection.price * rate).toFixed(2)),
    // the pre-sale price, shown crossed out; null when not on sale
    compare_at_price: convertCompareAt(collection.compare_at_price, rate),
    size_prices: convertSizePrices(collection.size_prices, rate),
    currency,
  }));

  if (producterror || !CollectionProducts) {
    logger.error({ producterror }, 'Error fetching products for collection');
    return res.status(500).json({
      message: 'Error fetching products for collection',
    });
  }

  res.status(200).json({
    message: 'Products fetched successfully for collection',
    products: convertedProductCollection,
    currency,
  });
};

export const GetProductByName = async (req: Request, res: Response) => {
  const currency = req.currency;
  const rates = await getCachedRates();
  const rate = getRate(rates, currency);
  const Slug = req.params.slug;

  const { data: product, error: productError } = await getOrSetCache(
    `product:${Slug}`,
    PRODUCTS_CACHE_TTL,
    async () =>
      await supabaseAdmin
        .from('products')
        .select(
          'id,name,slug,description,price,compare_at_price,size,quantity,image,size_prices,collections(name,slug)',
        )
        .ilike('slug', `%${Slug}%`)
        .eq('is_active', true),
  );
  if (productError || !product) {
    logger.error({ productError }, 'Product not found');
    return res.status(404).json({ message: 'Product not found' });
  }

  const convertedProduct = product.map((product) => ({
    ...product,
    price: parseFloat((product.price * rate).toFixed(2)),
    // the pre-sale price, shown crossed out; null when not on sale
    compare_at_price: convertCompareAt(product.compare_at_price, rate),
    size_prices: convertSizePrices(product.size_prices, rate),
  }));

  res.status(200).json({
    message: 'Product fetched successfully',
    product: convertedProduct,
  });
};
